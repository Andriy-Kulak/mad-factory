import { daysBetween } from "./format.ts";
import type { AdRelation } from "../../src/lib/tracked-source-input.ts";
import { GROUP_FIELDS, labelOf, type CreativeFields } from "./creative-groups.ts";

/*
 * Competitor ad cards: grouping Ad Library rows into one card per collation (Meta's "N ads use this creative"),
 * plus the filters, sorts and URL format the Competitor ads browser uses. Pure, so it runs on server and client.
 */

export interface ImpressionRank {
  rank: number;
  prevRank: number | null;
  observedAt: string;
}

const DAY_MS = 86_400_000;

/** One scrape run of one tracked source, as far as ranking cares. `adsSeen` is how deep into the sorted list it got. */
export interface RankRun {
  id: string;
  trackedSourceId: string;
  startedAt: string;
  status: string;
  adsSeen: number;
}

/** A rank older than this says nothing about what is on top now, so it is not shown. */
export const RANK_MAX_AGE_DAYS = 7;

/**
 * The runs that make up each tracked source's current ranking, newest first, and the run to compare it with.
 * A run that failed partway still read the top of the list, so the newest run counts for the ranks it reached
 * and an older run only fills in the ranks below that, back to the last run that finished. `previous` is the
 * newest usable run from an earlier day. Runs older than RANK_MAX_AGE_DAYS are ignored.
 */
export function pickRankRuns(runs: RankRun[], now = Date.now()): { current: RankRun[]; previous: RankRun | null }[] {
  const cutoff = new Date(now - RANK_MAX_AGE_DAYS * DAY_MS).toISOString();
  const bySource = new Map<string, RankRun[]>();
  for (const r of runs) {
    if (r.startedAt < cutoff) continue;
    bySource.set(r.trackedSourceId, [...(bySource.get(r.trackedSourceId) ?? []), r]);
  }
  return [...bySource.values()].flatMap((list) => {
    const sorted = [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const current: RankRun[] = [];
    let depth = 0;
    for (const r of sorted) {
      const done = r.status === "done";
      if (!done && r.adsSeen <= depth) continue;
      current.push(r);
      depth = Math.max(depth, r.adsSeen);
      if (done) break;
    }
    if (!current.length) return [];
    const day = current[0]!.startedAt.slice(0, 10);
    const previous = sorted.find((r) => r.startedAt.slice(0, 10) < day && (r.status === "done" || r.adsSeen > 0)) ?? null;
    return [{ current, previous }];
  });
}

export interface RankObservation {
  runId: string;
  adId: string;
  rank: number;
  observedAt: string;
  collationId?: string | null;
}

const rankKeyOf = (o: Pick<RankObservation, "adId" | "collationId">) => (o.collationId ? `c:${o.collationId}` : `a:${o.adId}`);

/**
 * Collapse duplicate collations inside one run so every collation card gets a dense rank without gaps.
 * Idempotent for runs already written with collation ranks, and preserves sparse ranks when no duplicates exist.
 */
function normalizeRunRanks(obs: RankObservation[]): { obs: RankObservation; key: string; cardRank: number }[] {
  const sorted = [...obs].sort((a, b) => a.rank - b.rank || a.observedAt.localeCompare(b.observedAt) || a.adId.localeCompare(b.adId));
  const byKey = new Map<string, number>();
  const usedRaw = new Set<number>();
  let dups = 0;
  return sorted.map((o) => {
    const key = rankKeyOf(o);
    const existing = byKey.get(key);
    if (existing != null) {
      if (!usedRaw.has(o.rank)) {
        usedRaw.add(o.rank);
        dups++;
      }
      return { obs: o, key, cardRank: existing };
    }
    usedRaw.add(o.rank);
    const cardRank = Math.max(1, o.rank - dups);
    byKey.set(key, cardRank);
    return { obs: o, key, cardRank };
  });
}

/**
 * Current rank per ad from the runs pickRankRuns chose. An ad the newest run did not see, at a rank that run
 * did reach, has left the top of the list and gets no rank. Multiple ads in the same collation share one card
 * rank, and movement (prevRank) tracks the collation across scrapes. An ad surfaced by several sources keeps its
 * best rank.
 */
export function currentRanks(picked: { current: RankRun[]; previous: RankRun | null }[], observations: RankObservation[]): Map<string, ImpressionRank> {
  const byRun = new Map<string, RankObservation[]>();
  for (const o of observations) byRun.set(o.runId, [...(byRun.get(o.runId) ?? []), o]);
  const out = new Map<string, ImpressionRank>();
  for (const { current, previous } of picked) {
    const source = new Map<string, { rank: ImpressionRank; key: string }>();
    const seenKeys = new Set<string>();
    let depth = 0;
    for (const run of current) {
      const obs = normalizeRunRanks(byRun.get(run.id) ?? []);
      const runKeys = new Set<string>();
      for (const { obs: o, key, cardRank } of obs) {
        if (cardRank > depth && !seenKeys.has(key) && !source.has(o.adId)) {
          source.set(o.adId, { rank: { rank: cardRank, prevRank: null, observedAt: o.observedAt }, key });
        }
        runKeys.add(key);
      }
      for (const key of runKeys) seenKeys.add(key);
      depth = Math.max(depth, ...obs.map((o) => o.cardRank));
    }
    const prevByKey = new Map<string, number>();
    for (const { key, cardRank } of previous ? normalizeRunRanks(byRun.get(previous.id) ?? []) : []) {
      prevByKey.set(key, Math.min(prevByKey.get(key) ?? Infinity, cardRank));
    }
    for (const [adId, { rank: r, key }] of source) {
      const prev = prevByKey.get(key);
      if (prev != null) r.prevRank = prev;
      const cur = out.get(adId);
      if (!cur || r.rank < cur.rank) out.set(adId, r);
    }
  }
  return out;
}

export const WINNER_MAX_RANK = 10;
export const WINNER_MIN_DAYS = 21;
/** Working = still running 21+ days and top 10 by impressions or scaled to this many versions. */
export const WORKING_MIN_VERSIONS = 5;
/**
 * Early signal = launched in the last 14 days, still running, and already top 10 by impressions. Versions don't
 * count here: advertisers often launch a creative straight into many versions (languages, ad sets).
 */
export const EARLY_MAX_AGE_DAYS = 14;

/**
 * What an ad card's longevity, rank and versions suggest. `working`: Meta and the advertiser have kept it alive for
 * weeks. `early`: too new for that, but already ranking or scaling.
 */
export type AdSignal = "working" | "early";

/** The card's media file's creative profile: the groupable fields plus the first spoken (else on-screen) line. */
export interface CardProfile {
  fields: CreativeFields;
  hook: string | null;
}

/** One Ad Library row as the loader reads it (lib/queries.ts competitorAds). */
export interface AdSourceRow {
  id: string;
  /** Ad Library id (ad_archive_id). */
  externalId: string;
  advertiserId: string | null;
  advertiserName: string | null;
  avatarUrl: string | null;
  body: string | null;
  title: string | null;
  cta: string | null;
  linkUrl: string | null;
  /** Display link Meta shows under the media, e.g. "example.com". */
  caption: string | null;
  format: string | null;
  startDate: string | null;
  endDate: string | null;
  isActive: boolean | null;
  platforms: string[];
  collationId: string | null;
  collationCount: number | null;
  firstSeenAt: string;
  media: { url: string; type: string; sha256: string } | null;
  /** Direct competitor or adjacent niche, from the tracked source that surfaced the ad. */
  relation: AdRelation;
}

export interface AdCard extends AdSourceRow {
  rank: ImpressionRank | null;
  winner: boolean;
  /** Ads sharing this card's collation (Meta's own count when larger than what we stored). */
  versions: number;
  /** Days from start to end (or today while running). */
  days: number | null;
  /** Every stored ad in the card's group; the card counts as a favorite when any of them is starred. */
  memberIds: string[];
  signal: AdSignal | null;
  /** Null until the media is profiled (`pnpm creatives profile`). */
  profile: CardProfile | null;
}

export function signalOf(ad: { isActive: boolean | null; startDate: string | null; rank: ImpressionRank | null; versions: number }, now = Date.now()): AdSignal | null {
  if (ad.isActive !== true) return null;
  const age = daysSince(ad.startDate, now);
  if (age == null) return null;
  const top = !!ad.rank && ad.rank.rank <= WINNER_MAX_RANK;
  if (age >= WINNER_MIN_DAYS && (top || ad.versions >= WORKING_MIN_VERSIONS)) return "working";
  if (age <= EARLY_MAX_AGE_DAYS && top) return "early";
  return null;
}

/** Dimensions the Insights tables group by; every one is also a Competitor ads filter (`by` + `v`). */
export const INSIGHT_DIMS = {
  angle: "Angle",
  audience: "Persona",
  hook: "Hook type",
  format: "Format",
  landing: "Landing page",
} as const;
export type InsightDim = keyof typeof INSIGHT_DIMS;
export const isInsightDim = (v: string): v is InsightDim => v in INSIGHT_DIMS;

/** Landing page without protocol, "www.", query, hash or trailing slash: "example.com/quiz". */
export function landingOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** A card's value on a dimension; "none" when the field is empty, null when the card isn't profiled (profile dims). */
export function dimValue(card: Pick<AdCard, "linkUrl" | "profile">, dim: InsightDim): string | null {
  if (dim === "landing") return landingOf(card.linkUrl) ?? "none";
  if (!card.profile) return null;
  return GROUP_FIELDS[dim].get(card.profile.fields) ?? "none";
}

export const dimValueLabel = (dim: InsightDim, value: string) => (dim === "landing" || value === "none" ? value : labelOf(value));

/** Winner = top-ranked by impressions in its latest scrape, still running, and running for weeks. */
export function isWinner(ad: { isActive: boolean | null; startDate: string | null }, rank: ImpressionRank | null | undefined, now = Date.now()): boolean {
  if (!rank || rank.rank > WINNER_MAX_RANK || ad.isActive !== true) return false;
  return (daysSince(ad.startDate, now) ?? 0) >= WINNER_MIN_DAYS;
}

function daysSince(date: string | null, now: number): number | null {
  if (!date) return null;
  return Math.max(0, Math.round((now - Date.parse(date.length === 10 ? `${date}T12:00:00Z` : date)) / DAY_MS));
}

/**
 * One card per collation group; ads without a collation stand alone. The card shows the group's best-ranked ad
 * (else the most recently started one).
 */
export function groupAdCards(rows: AdSourceRow[], ranks: Map<string, ImpressionRank>, now = Date.now()): AdCard[] {
  const groups = new Map<string, AdSourceRow[]>();
  for (const r of rows) {
    const key = r.collationId ? `c:${r.collationId}` : `a:${r.id}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((g) => {
    const rep = [...g].sort((a, b) => {
      const ra = ranks.get(a.id);
      const rb = ranks.get(b.id);
      const rankDiff = (ra?.rank ?? Infinity) - (rb?.rank ?? Infinity);
      if (rankDiff !== 0) return rankDiff;
      if (ra && rb) {
        return ra.observedAt.localeCompare(rb.observedAt) || (a.startDate ?? "\uffff").localeCompare(b.startDate ?? "\uffff");
      }
      return (b.startDate ?? "").localeCompare(a.startDate ?? "");
    })[0]!;
    const rank = ranks.get(rep.id) ?? null;
    const versions = Math.max(g.length, ...g.map((r) => r.collationCount ?? 1));
    return {
      ...rep,
      rank,
      winner: isWinner(rep, rank, now),
      versions,
      days: rep.startDate ? daysBetween(rep.startDate, (rep.isActive ? null : rep.endDate) ?? new Date(now).toISOString()) : null,
      memberIds: g.map((r) => r.id),
      signal: signalOf({ ...rep, rank, versions }, now),
      profile: null,
    };
  });
}

export type AdSort = "impressions" | "newest" | "longest" | "variants";
export type AdStatus = "active" | "ended";
export type AdFormat = "video" | "image";
export type AdView = "cards" | "table";

export interface AdFilters {
  /** Direct competitors or adjacent niches; both when null. */
  relation: AdRelation | null;
  /** advertiser ids; all when empty. */
  advertisers: string[];
  q: string;
  status: AdStatus | null;
  format: AdFormat | null;
  winners: boolean;
  signal: AdSignal | null;
  /** One Insights dimension and its value (from an Insights link). */
  by: InsightDim | null;
  v: string | null;
  favorites: boolean;
  /** Launched within the last N days. */
  launchedDays: number | null;
  /** Running for at least N days. */
  minDays: number | null;
  sort: AdSort;
  view: AdView;
}

export type SearchParams = Record<string, string | string[] | undefined>;

export const NO_AD_FILTERS: Omit<AdFilters, "sort" | "view"> = {
  relation: null,
  advertisers: [],
  q: "",
  status: null,
  format: null,
  winners: false,
  signal: null,
  by: null,
  v: null,
  favorites: false,
  launchedDays: null,
  minDays: null,
};
const SORTS: AdSort[] = ["impressions", "newest", "longest", "variants"];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []).map((s) => s.trim()).filter(Boolean);
const posInt = (v: string | string[] | undefined) => {
  const n = Number(one(v));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

export function parseAdFilters(sp: SearchParams): AdFilters {
  const sort = one(sp.sort) as AdSort;
  const status = one(sp.status) || (one(sp.active) === "yes" ? "active" : one(sp.active) === "no" ? "ended" : "");
  const format = one(sp.format);
  const relation = one(sp.rel);
  const signal = one(sp.signal);
  const by = one(sp.by);
  const v = one(sp.v);
  return {
    relation: relation === "competitor" || relation === "inspiration" ? relation : null,
    advertisers: many(sp.adv),
    q: one(sp.q),
    status: status === "active" || status === "ended" ? status : null,
    format: format === "video" || format === "image" ? format : null,
    winners: one(sp.winners) === "1",
    signal: signal === "working" || signal === "early" ? signal : null,
    by: isInsightDim(by) && v ? by : null,
    v: isInsightDim(by) && v ? v : null,
    favorites: one(sp.fav) === "1",
    launchedDays: posInt(sp.launched),
    minDays: posInt(sp.mindays),
    sort: SORTS.includes(sort) ? sort : "impressions",
    view: one(sp.view) === "table" ? "table" : "cards",
  };
}

/** Query string for `f`; defaults are left out so URLs stay short. */
export function adFiltersHref(f: AdFilters): string {
  const s = new URLSearchParams();
  if (f.relation) s.set("rel", f.relation);
  for (const a of f.advertisers) s.append("adv", a);
  if (f.q) s.set("q", f.q);
  if (f.status) s.set("status", f.status);
  if (f.format) s.set("format", f.format);
  if (f.winners) s.set("winners", "1");
  if (f.signal) s.set("signal", f.signal);
  if (f.by && f.v) s.set("by", f.by), s.set("v", f.v);
  if (f.favorites) s.set("fav", "1");
  if (f.launchedDays) s.set("launched", String(f.launchedDays));
  if (f.minDays) s.set("mindays", String(f.minDays));
  if (f.sort !== "impressions") s.set("sort", f.sort);
  if (f.view !== "cards") s.set("view", f.view);
  const str = s.toString();
  return str ? `?${str}` : "?";
}

export function activeAdFilterCount(f: AdFilters): number {
  return [!!f.relation, f.advertisers.length > 0, !!f.q, !!f.status, !!f.format, f.winners, !!f.signal, !!f.v, f.favorites, !!f.launchedDays, !!f.minDays].filter(Boolean).length;
}

export const mediaFormat = (c: Pick<AdCard, "media" | "format">): AdFormat | null =>
  c.media ? (c.media.type === "image" ? "image" : "video") : c.format === "IMAGE" ? "image" : c.format === "VIDEO" ? "video" : null;

/** `favorites` holds starred ad ids; a card matches the favorites filter when any ad in its group is starred. */
export function applyAdFilters(cards: AdCard[], f: AdFilters, now = Date.now(), favorites: ReadonlySet<string> = new Set()): AdCard[] {
  const advertisers = new Set(f.advertisers);
  const q = f.q.toLowerCase();
  const since = f.launchedDays ? new Date(now - f.launchedDays * DAY_MS).toISOString().slice(0, 10) : null;
  return cards.filter(
    (c) =>
      (!f.relation || c.relation === f.relation) &&
      (!advertisers.size || advertisers.has(c.advertiserId ?? "")) &&
      (!q || [c.body, c.title, c.advertiserName, c.caption].some((s) => s?.toLowerCase().includes(q))) &&
      (!f.status || (f.status === "active" ? c.isActive === true : c.isActive === false)) &&
      (!f.format || mediaFormat(c) === f.format) &&
      (!f.winners || c.winner) &&
      (!f.signal || c.signal === f.signal) &&
      (!f.by || !f.v || dimValue(c, f.by) === f.v) &&
      (!f.favorites || c.memberIds.some((id) => favorites.has(id))) &&
      (!since || (c.startDate != null && c.startDate.slice(0, 10) >= since)) &&
      (!f.minDays || (c.days ?? 0) >= f.minDays),
  );
}

const byStartDesc = (a: AdCard, b: AdCard) => (b.startDate ?? "").localeCompare(a.startDate ?? "") || a.id.localeCompare(b.id);

/**
 * impressions = best Ad Library rank first, unranked after by launch date; newest = latest launch first;
 * longest = running ads first, earliest start first; variants = most versions first.
 */
export function sortAdCards(cards: AdCard[], sort: AdSort): AdCard[] {
  return [...cards].sort((a, b) => {
    if (sort === "newest") return byStartDesc(a, b);
    if (sort === "variants") return b.versions - a.versions || (a.rank?.rank ?? Infinity) - (b.rank?.rank ?? Infinity) || byStartDesc(a, b);
    if (sort === "longest") {
      const active = (v: boolean | null) => (v === true ? 0 : v === false ? 1 : 2);
      return active(a.isActive) - active(b.isActive) || (b.days ?? -1) - (a.days ?? -1) || a.id.localeCompare(b.id);
    }
    const ra = a.rank?.rank ?? Infinity;
    const rb = b.rank?.rank ?? Infinity;
    return ra === rb ? byStartDesc(a, b) : ra - rb;
  });
}

/** Hook line: the headline if it isn't a Meta template, else the first clean line of body copy. */
export function hookOf(ad: { title: string | null; body: string | null; advertiserName: string | null }): string {
  const clean = (v: string | null) =>
    (v ?? "")
      .split("\n")
      .map((s) => s.trim())
      .find((s) => s && !s.includes("{{"));
  return clean(ad.title) ?? clean(ad.body) ?? ad.advertiserName ?? "Untitled";
}

/** Meta templates ({{product.name}}) aren't real copy. */
export const cleanText = (v: string | null) => (v && !v.includes("{{") ? v.trim() : null);

/** Cards per Competitor ads page; the browser fetches the next page as you scroll. */
export const AD_PAGE_SIZE = 36;

export interface AdAdvertiser {
  id: string;
  name: string;
  avatar: string | null;
  ads: number;
  running: number;
}

/** URLSearchParams as the SearchParams parseAdFilters reads (repeated keys become arrays). */
export function searchParamsOf(sp: URLSearchParams): SearchParams {
  const out: SearchParams = {};
  for (const key of new Set(sp.keys())) {
    const all = sp.getAll(key);
    out[key] = all.length > 1 ? all : all[0];
  }
  return out;
}

/**
 * When the ranks on these cards were read from the Ad Library. Each advertiser's ranking is as fresh as its newest
 * observation; `oldest` is the stalest advertiser's, which is what the page can promise, `newest` the freshest.
 */
export function ranksAsOf(cards: AdCard[]): { oldest: string; newest: string } | null {
  const byAdvertiser = new Map<string, string>();
  for (const c of cards) {
    if (!c.rank) continue;
    const id = c.advertiserId ?? "";
    const cur = byAdvertiser.get(id);
    if (!cur || c.rank.observedAt > cur) byAdvertiser.set(id, c.rank.observedAt);
  }
  const times = [...byAdvertiser.values()].sort();
  return times.length ? { oldest: times[0]!, newest: times[times.length - 1]! } : null;
}

/**
 * One page of the Competitor ads browser, filtered and sorted on the server so the browser never holds every ad,
 * plus the page-wide numbers (stats, advertiser list) that are computed over all cards.
 */
export function adCardsPage(cards: AdCard[], f: AdFilters, favorites: ReadonlySet<string>, offset: number, limit = AD_PAGE_SIZE, now = Date.now()) {
  const matched = sortAdCards(applyAdFilters(cards, f, now, favorites), f.sort);
  const weekAgo = new Date(now - 7 * DAY_MS).toISOString().slice(0, 10);
  const advertisers = new Map<string, AdAdvertiser>();
  let running = 0;
  let longest = 0;
  for (const a of cards) {
    const id = a.advertiserId ?? "";
    const cur = advertisers.get(id) ?? { id, name: a.advertiserName ?? "Unknown advertiser", avatar: a.avatarUrl, ads: 0, running: 0 };
    cur.ads++;
    if (a.isActive) {
      cur.running++;
      running++;
      longest = Math.max(longest, a.days ?? 0);
    }
    advertisers.set(id, cur);
  }
  return {
    ads: matched.slice(offset, offset + limit),
    offset,
    matched: matched.length,
    total: cards.length,
    stats: {
      running,
      winners: cards.filter((a) => a.winner).length,
      launched7: cards.filter((a) => (a.startDate ?? "") >= weekAgo).length,
      ranked: cards.filter((a) => a.rank).length,
      longest,
    },
    ranksAsOf: ranksAsOf(matched),
    advertisers: [...advertisers.values()].sort((x, y) => y.ads - x.ads),
    adjacent: cards.filter((a) => a.relation === "inspiration").length,
    favCount: cards.filter((a) => a.memberIds.some((id) => favorites.has(id))).length,
  };
}
