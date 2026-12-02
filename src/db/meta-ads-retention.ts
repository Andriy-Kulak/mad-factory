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
