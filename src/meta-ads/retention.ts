import { getDb, unwrap } from "../db/client.ts";
import { addMetaAdsChange } from "../db/meta-ads.ts";
import { retentionRange } from "../db/meta-ads-retention.ts";
import type { Insert, Json } from "../db/types.ts";
import { dateInZone } from "../apple-ads/map.ts";
import { MetaAdsClient } from "./client.ts";
import type { ApiObject, ApiPage } from "./types.ts";

export const RETENTION_FIELDS = [
  "ad_id",
  "date_start",
  "date_stop",
  "account_currency",
  "attribution_setting",
  "impressions",
  "reach",
  "spend",
  "inline_link_clicks",
  "actions",
  "action_values",
  "conversions",
  "purchase_roas",
  "video_play_actions",
  "video_avg_time_watched_actions",
  "video_play_curve_actions",
  "video_p25_watched_actions",
  "video_p50_watched_actions",
  "video_p75_watched_actions",
  "video_p95_watched_actions",
  "video_p100_watched_actions",
  "video_thruplay_watched_actions",
].join(",");

export function retentionParams(since: string, until: string) {
  retentionRange(since, until);
  return { fields: RETENTION_FIELDS, time_range: JSON.stringify({ since, until }), use_unified_attribution_setting: true };
}

/** A fixed, comparable window independent of the daily sync's attribution backfill length. */
export function completedRetentionRange(timezone: string, now = new Date()) {
  return { since: dateInZone(timezone, 7, now), until: dateInZone(timezone, 1, now) };
}

export function accountRetentionParams(since: string, until: string) {
  return { ...retentionParams(since, until), level: "ad", limit: 500 };
}

/** One range response per video ad, never an average of daily curves. Missing responses stay empty. */
export function videoRetentionRows(
  insights: ApiObject[],
  ads: { id: string; creative_id?: string | null }[],
  videoCreativeIds: Set<string>,
  context: { productId: string; accountId: string; currency: string; timezone: string; since: string; until: string; fetchedAt: string },
): Insert<"meta_ads_video_retention">[] {
  const { since, until } = context;
  const byAd = new Map<string, ApiObject>();
  for (const insight of insights) {
    const id = String(insight.ad_id ?? "");
    if (insight.date_start !== since || insight.date_stop !== until || !id || byAd.has(id)) throw new Error("Expected one exact-window retention response per ad");
    byAd.set(id, insight);
  }
  return ads
    .filter((ad) => {
      const insight = byAd.get(ad.id);
      return (ad.creative_id != null && videoCreativeIds.has(ad.creative_id)) || (Array.isArray(insight?.video_play_actions) && insight.video_play_actions.length > 0);
    })
    .map((ad) => ({
      product_id: context.productId,
      ad_account_id: context.accountId,
      ad_id: ad.id,
      creative_id: ad.creative_id ?? null,
      since,
      until,
      currency: context.currency,
      account_timezone: context.timezone,
      fetched_at: context.fetchedAt,
      request: accountRetentionParams(since, until),
      insights: (byAd.has(ad.id) ? [byAd.get(ad.id)!] : []) as Json,
    }));
}

/** Meta GETs only; writes are limited to our snapshot table and API-call journal. */
export async function refreshVideoRetention(productId: string, adIds: string[], since: string, until: string) {
  const params = retentionParams(since, until);
  const ids = [...new Set(adIds)];
  if (!ids.length || ids.length > 10) throw new Error("Choose between 1 and 10 ads");
  const db = getDb();
  const ads = unwrap(await db.from("meta_ads_ads").select("id,creative_id,campaign_id").in("id", ids), "ads");
  const campaigns = unwrap(
    await db
      .from("meta_ads_campaigns")
      .select("id,product_id,ad_account_id")
      .eq("product_id", productId)
      .in(
        "id",
        ads.map((ad) => ad.campaign_id),
      ),
    "campaigns",
  );
  // Check every ad belongs to the requested product before making any Meta call.
  for (const id of ids) {
    const ad = ads.find((ad) => ad.id === id);
    if (!ad || !campaigns.some((campaign) => campaign.id === ad.campaign_id)) throw new Error(`Ad ${id} is not stored for this product; sync it first`);
  }
  for (const accountId of [...new Set(campaigns.map((campaign) => campaign.ad_account_id))]) {
    const client = new MetaAdsClient({
      maxCalls: ids.length + 1,
      journal: async (entry) => {
        await addMetaAdsChange({
          at: new Date().toISOString(),
          actor: "meta-ads retention",
          product_id: productId,
          ad_account_id: accountId,
          method: entry.method,
          path: entry.path,
          is_write: false,
          request: entry.params,
          status: entry.status,
          usage: entry.usage,
          response: entry.error ? { error: entry.error } : null,
        });
      },
    });
    const account = await client.get<ApiObject>(`/${accountId}`, { fields: "currency,timezone_name" });
    if (typeof account.currency !== "string" || typeof account.timezone_name !== "string") throw new Error("Meta account returned no currency or timezone");
    for (const ad of ads.filter((ad) => campaigns.some((campaign) => campaign.id === ad.campaign_id && campaign.ad_account_id === accountId))) {
      const response = await client.get<ApiPage<ApiObject>>(`/${ad.id}/insights`, params);
      const insights = retentionInsights(response, ad.id, since, until);
      const { error } = await db.from("meta_ads_video_retention").upsert(
        {
          product_id: productId,
          ad_id: ad.id,
          since,
          until,
          ad_account_id: accountId,
          creative_id: ad.creative_id,
          account_timezone: account.timezone_name,
          currency: account.currency,
          request: params,
          insights,
          fetched_at: new Date().toISOString(),
        },
        { onConflict: "product_id,ad_id,since,until" },
      );
      if (error) throw new Error(`store video retention: ${error.message}`);
    }
  }
}

/** Reject a response for another ad/window before persisting it; an empty range stays empty. */
export function retentionInsights(response: ApiPage<ApiObject>, adId: string, since: string, until: string): Json {
  if (!Array.isArray(response.data) || response.data.length > 1 || response.paging?.next) throw new Error("Expected a single range-level Insights response");
  const insight = response.data[0];
  if (insight && (insight.ad_id !== adId || insight.date_start !== since || insight.date_stop !== until)) throw new Error("Meta returned a different ad or date range");
  return response.data as Json;
}
