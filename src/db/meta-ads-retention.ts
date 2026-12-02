import { buildRetentionComparison, type RetentionAdIdentity, type RetentionComparison, type RetentionCreative, type RetentionSnapshot } from "../meta-ads/retention-comparison.ts";
import { getDb, unwrap } from "./client.ts";

export function retentionRange(since: string, until: string): { since: string; until: string } {
  for (const date of [since, until]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw new Error("Expected valid --since and --until dates (YYYY-MM-DD)");
    }
  }
  if (since > until) throw new Error("since must be on or before until");
  return { since, until };
}

/** Exact-window snapshots only: never combine averages or retention histograms across days. */
export async function readVideoRetention(productId: string, adIds: string[], since: string, until: string) {
  retentionRange(since, until);
  adIds = [...new Set(adIds)];
  if (!adIds.length || adIds.length > 10) throw new Error("Choose between 1 and 10 ads");
  const data = unwrap(
    await getDb().from("meta_ads_video_retention").select("*").eq("product_id", productId).in("ad_id", adIds).eq("since", since).eq("until", until).order("ad_id"),
    "video retention",
  );
  return {
    range: { since, until },
    notes: [
      "Exact-window Meta API responses; compare identical dates, attribution settings and delivery context.",
      "video_play_curve_actions contains Meta histogram buckets, not one value per second. Raw buckets are preserved without inferred timestamps.",
      "Missing metrics are unavailable, not zero. Averages and curves must not be summed or averaged across daily rows.",
      "No Insights row means no data returned for the range; it is not a zero-performance measurement.",
    ],
    missingAdIds: adIds.filter((id) => !data.some((row) => row.ad_id === id)),
    ads: data,
  };
}

async function allRetentionRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, context: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const data = unwrap(await page(from, from + 999), context);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

/** Stored data only: the web host never needs Meta credentials or makes Meta API calls. */
export async function loadVideoComparison(productId: string): Promise<RetentionComparison> {
  const db = getDb();
  const [snapshots, campaigns] = await Promise.all([
    allRetentionRows<RetentionSnapshot>(
      (from, to) =>
        db
          .from("meta_ads_video_retention")
          .select("ad_id,creative_id,since,until,fetched_at,currency,account_timezone,insights")
          .eq("product_id", productId)
          .order("until", { ascending: false })
          .order("since", { ascending: false })
          .order("ad_id")
          .range(from, to),
      "meta_ads_video_retention",
    ),
    allRetentionRows<{ id: string }>((from, to) => db.from("meta_ads_campaigns").select("id").eq("product_id", productId).order("id").range(from, to), "meta_ads_campaigns"),
  ]);
  if (!snapshots.length) return { ranges: [], ads: [] };
  const campaignIds = campaigns.map((campaign) => campaign.id);
  const [ads, adsets, creatives] = await Promise.all([
    campaignIds.length
      ? allRetentionRows<RetentionAdIdentity>(
          (from, to) => db.from("meta_ads_ads").select("id,name,adset_id,status,effective_status").in("campaign_id", campaignIds).order("id").range(from, to),
          "meta_ads_ads",
        )
      : Promise.resolve([]),
    campaignIds.length
      ? allRetentionRows<{ id: string; name: string }>((from, to) => db.from("meta_ads_adsets").select("id,name").in("campaign_id", campaignIds).order("id").range(from, to), "meta_ads_adsets")
      : Promise.resolve([]),
    allRetentionRows<RetentionCreative>((from, to) => db.from("meta_ads_creatives").select("id,thumbnail_url,sha256").eq("product_id", productId).order("id").range(from, to), "meta_ads_creatives"),
  ]);
  return buildRetentionComparison(snapshots, ads, adsets, creatives);
}
