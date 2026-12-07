import type { Json } from "../db/types.ts";

export interface RetentionRange {
  key: string;
  since: string;
  until: string;
}

export interface RetentionAd {
  adId: string;
  name: string;
  adsetId: string | null;
  adsetName: string;
  status: string;
  thumbnailUrl: string | null;
  mediaSha256: string | null;
  since: string;
  until: string;
  fetchedAt: string;
  currency: string;
  accountTimezone: string;
  attribution: string | null;
  hasData: boolean;
  videoPlays: number | null;
  avgWatchSeconds: number | null;
  threeSecondViews: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p95: number | null;
  p100: number | null;
  thruplays: number | null;
  impressions: number | null;
  spend: number | null;
  linkClicks: number | null;
  landingPageViews: number | null;
  purchases: number | null;
  purchaseValue: number | null;
  roas: number | null;
  /** Raw API histogram values. The array index is not a timestamp. */
  curve: number[] | null;
}

export interface RetentionComparison {
  ranges: RetentionRange[];
  ads: RetentionAd[];
}

export interface RetentionSnapshot {
  ad_id: string;
  creative_id: string | null;
  since: string;
  until: string;
  fetched_at: string;
  currency: string;
  account_timezone: string;
  insights: Json;
}

export interface RetentionAdIdentity {
  id: string;
  name: string;
  adset_id: string;
  status: string;
  effective_status: string | null;
}

export interface RetentionCreative {
  id: string;
  thumbnail_url: string | null;
  sha256: string | null;
}

type ObjectValue = Record<string, unknown>;

const record = (value: unknown): ObjectValue => (value && typeof value === "object" && !Array.isArray(value) ? (value as ObjectValue) : {});
const finite = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

/** Aliases describe overlapping outcomes; choose the first available action, never sum them. */
function actionMetric(value: unknown, priorities: string[]): number | null {
  if (!Array.isArray(value)) return null;
  for (const type of priorities) {
    const entry = value.find((entry) => record(entry).action_type === type);
    const number = finite(record(entry).value);
    if (number !== null) return number;
  }
  return null;
}

function histogram(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const entry = value.find((entry) => record(entry).action_type === "video_view");
  const bins = record(entry).value;
  if (!Array.isArray(bins) || !bins.length || !bins.every((bin) => typeof bin === "number" && Number.isFinite(bin) && bin >= 0 && bin <= 100)) return null;
  return [...bins];
}

const PURCHASE_TYPES = ["app_custom_event.fb_mobile_purchase", "omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase"];

/** Keep each exact-window response independent. No average or curve is combined across dates. */
export function buildRetentionComparison(snapshots: RetentionSnapshot[], ads: RetentionAdIdentity[], adsets: { id: string; name: string }[], creatives: RetentionCreative[]): RetentionComparison {
  const adById = new Map(ads.map((ad) => [ad.id, ad]));
  const adsetById = new Map(adsets.map((adset) => [adset.id, adset]));
  const creativeById = new Map(creatives.map((creative) => [creative.id, creative]));
  const ranges = new Map<string, RetentionRange>();
  const rows = snapshots.map((snapshot): RetentionAd => {
    const key = `${snapshot.since}:${snapshot.until}`;
    ranges.set(key, { key, since: snapshot.since, until: snapshot.until });
    const ad = adById.get(snapshot.ad_id);
    // Use the creative captured with the snapshot, rather than the ad's current creative.
    const creative = snapshot.creative_id ? creativeById.get(snapshot.creative_id) : undefined;
    const hasData =
      Array.isArray(snapshot.insights) && snapshot.insights.length === 1 && snapshot.insights[0] !== null && typeof snapshot.insights[0] === "object" && !Array.isArray(snapshot.insights[0]);
    const insight = hasData ? record((snapshot.insights as Json[])[0]) : {};
    const video = (field: string) => actionMetric(insight[field], ["video_view"]);
    return {
      adId: snapshot.ad_id,
      name: ad?.name ?? `Ad ${snapshot.ad_id}`,
      adsetId: ad?.adset_id ?? null,
      adsetName: ad ? (adsetById.get(ad.adset_id)?.name ?? ad.adset_id) : "Unknown ad set",
      status: ad?.effective_status ?? ad?.status ?? "Unknown",
      thumbnailUrl: creative?.thumbnail_url ?? null,
      mediaSha256: creative?.sha256 ?? null,
      since: snapshot.since,
      until: snapshot.until,
      fetchedAt: snapshot.fetched_at,
      currency: snapshot.currency,
      accountTimezone: snapshot.account_timezone,
      attribution: typeof insight.attribution_setting === "string" ? insight.attribution_setting : null,
      hasData,
      videoPlays: video("video_play_actions"),
      avgWatchSeconds: video("video_avg_time_watched_actions"),
      threeSecondViews: actionMetric(insight.actions, ["video_view"]),
      p25: video("video_p25_watched_actions"),
      p50: video("video_p50_watched_actions"),
      p75: video("video_p75_watched_actions"),
      p95: video("video_p95_watched_actions"),
      p100: video("video_p100_watched_actions"),
      thruplays: video("video_thruplay_watched_actions"),
      impressions: finite(insight.impressions),
      spend: finite(insight.spend),
      linkClicks: finite(insight.inline_link_clicks),
      landingPageViews: actionMetric(insight.actions, ["landing_page_view", "omni_landing_page_view"]),
      purchases: actionMetric(insight.actions, PURCHASE_TYPES),
      purchaseValue: actionMetric(insight.action_values, PURCHASE_TYPES),
      roas: actionMetric(insight.purchase_roas, PURCHASE_TYPES),
      curve: histogram(insight.video_play_curve_actions),
    };
  });
  return {
    ranges: [...ranges.values()].sort((a, b) => b.until.localeCompare(a.until) || b.since.localeCompare(a.since)),
    ads: rows.sort((a, b) => b.until.localeCompare(a.until) || b.since.localeCompare(a.since) || (b.spend ?? -1) - (a.spend ?? -1) || a.name.localeCompare(b.name)),
  };
}

/** Filters are local and require exact date windows; no mixed-range totals. */
export function filterRetentionAds(data: RetentionAd[], rangeKey: string, adsetId: string): RetentionAd[] {
  return data.filter((ad) => `${ad.since}:${ad.until}` === rangeKey && (adsetId === "*" || ad.adsetId === adsetId));
}

/** Call after the visible range/ad-set filter so stale URL IDs cannot consume selection slots. */
export function initialRetentionSelection(ads: RetentionAd[], requested?: string): string[] {
  const available = ads.filter((ad) => ad.hasData);
  if (requested !== undefined) {
    const ids = new Set(available.map((ad) => ad.adId));
    return [
      ...new Set(
        requested
          .split(",")
          .map((id) => id.trim())
          .filter((id) => ids.has(id)),
      ),
    ].slice(0, 3);
  }
  return [...available]
    .sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1) || a.name.localeCompare(b.name))
    .slice(0, 2)
    .map((ad) => ad.adId);
}

/** Preserve the API's bucket positions and percentages; never stretch bins into seconds or video progress. */
export function retentionCurvePoints(ad: Pick<RetentionAd, "curve">): { bucket: number; rate: number }[] {
  return ad.curve?.map((rate, bucket) => ({ bucket, rate })) ?? [];
}

export interface RetentionSignals {
  hookRate: number | null;
  middleHoldRate: number | null;
  completionRate: number | null;
  linkCtr: number | null;
  purchasePerClick: number | null;
  cpa: number | null;
}

export const SIGNAL_DEFINITIONS = {
  hookRate: "3-second video views ÷ video starts × 100. Attention at the opening; this denominator is starts, not impressions.",
  middleHoldRate: "50% watches ÷ 25% watches × 100. Retention between two known video-progress checkpoints, not fixed seconds.",
  completionRate: "100% watches ÷ video starts × 100. Completion relative to starts; videos may differ in length.",
  linkCtr: "Inline link clicks ÷ impressions × 100.",
  purchasePerClick: "Attributed purchases ÷ inline link clicks × 100. A directional ratio, not a tracked click-cohort conversion rate: attribution can include views or engagements.",
  cpa: "Spend ÷ attributed purchases in the ad's account currency.",
} as const;

export const RETENTION_LIMITATIONS = [
  "Compare identical dates, currencies, attribution settings and account time zones. Delivery, audiences, placements, video lengths and spend can still differ.",
  "Missing metrics are unavailable, not zero. Zero or missing denominators produce unavailable rates.",
  "Attributed purchases can include view-through or engagement-through conversions. Purchases divided by link clicks is directional, not a click-only conversion rate or proof of post-click drop-off.",
  "Snapshots are exact-window responses. Never sum or average daily watch-time averages or curves to represent a range.",
  "Watch checkpoints use video progress, not seconds. Raw histogram array indexes are not timestamps and counts may include repeat plays.",
  "Retention identifies where attention declines; it does not prove which scene or sentence caused it. Review the video alongside these signals.",
  "Purchase counts and spend determine evidence strength. Low counts do not establish a winner, and an attention winner may have worse purchase performance.",
] as const;

const rate = (numerator: number | null, denominator: number | null): number | null => (numerator == null || denominator == null || denominator <= 0 ? null : (100 * numerator) / denominator);

export function retentionSignals(ad: RetentionAd): RetentionSignals {
  return {
    hookRate: rate(ad.threeSecondViews, ad.videoPlays),
    middleHoldRate: rate(ad.p50, ad.p25),
    completionRate: rate(ad.p100, ad.videoPlays),
    linkCtr: rate(ad.linkClicks, ad.impressions),
    purchasePerClick: rate(ad.purchases, ad.linkClicks),
    cpa: ad.spend == null || ad.purchases == null || ad.purchases <= 0 ? null : ad.spend / ad.purchases,
  };
}

/** Exact dates are mandatory. Optional ad and ad-set scopes intersect without a row limit. */
export function scopeRetentionComparison(ads: RetentionAd[], scope: { since: string; until: string; adsetIds?: string[]; adIds?: string[] }): RetentionAd[] {
  const adsets = new Set(scope.adsetIds ?? []);
  const ids = new Set(scope.adIds ?? []);
  return ads.filter((ad) => ad.since === scope.since && ad.until === scope.until && (!adsets.size || (ad.adsetId != null && adsets.has(ad.adsetId))) && (!ids.size || ids.has(ad.adId)));
}

/** Both the UI export and CLI use the same derived definitions and limitations. */
export function retentionComparisonReport(ads: RetentionAd[]) {
  const contexts = [...new Set(ads.map((ad) => `${ad.currency} · ${ad.attribution ?? "attribution unavailable"} · ${ad.accountTimezone}`))];
  return {
    definitions: SIGNAL_DEFINITIONS,
    limitations: RETENTION_LIMITATIONS,
    contexts,
    mixedContexts: contexts.length > 1,
    ads: ads.map((ad) => ({ ...ad, signals: retentionSignals(ad) })),
  };
}

/** A named, per-ad table; currencies and contexts are never pooled into account totals. */
export function formatRetentionComparison(ads: RetentionAd[]): string {
  const count = (value: number | null) => (value == null ? "–" : value.toLocaleString("en-US"));
  const percent = (value: number | null) => (value == null ? "–" : `${value.toFixed(1)}%`);
  const cash = (value: number | null, currency: string) => (value == null ? "–" : `${currency} ${value.toFixed(2)}`);
  const safe = (value: string) => value.replaceAll("|", "\\|").replace(/[\r\n]/g, " ");
  const lines = [
    "| Ad | Ad set | Spend | Purchases · CPA | ROAS | Starts · avg watch | 3s / starts | 50% / 25% | Link CTR | Purchases / link clicks |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const ad of ads) {
    const signal = retentionSignals(ad);
    lines.push(
      `| ${safe(ad.name)} | ${safe(ad.adsetName)} | ${cash(ad.spend, ad.currency)} | ${count(ad.purchases)} · ${cash(signal.cpa, ad.currency)} | ${ad.roas == null ? "–" : `${ad.roas.toFixed(2)}×`} | ${count(ad.videoPlays)} · ${ad.avgWatchSeconds == null ? "–" : `${ad.avgWatchSeconds}s`} | ${percent(signal.hookRate)} | ${percent(signal.middleHoldRate)} | ${percent(signal.linkCtr)} | ${percent(signal.purchasePerClick)} |`,
    );
  }
  if (!ads.length) lines.push("\nNo stored snapshots match these dates and filters. Fetch the exact range with retention --refresh first.");
  const report = retentionComparisonReport(ads);
  if (report.mixedContexts) lines.push("\nDifferent attribution settings, currencies or account time zones: treat the comparison as directional.");
  lines.push("\nDefinitions:", ...Object.entries(SIGNAL_DEFINITIONS).map(([key, value]) => `- ${key}: ${value}`), "\nLimitations:", ...RETENTION_LIMITATIONS.map((value) => `- ${value}`));
  return lines.join("\n");
}
