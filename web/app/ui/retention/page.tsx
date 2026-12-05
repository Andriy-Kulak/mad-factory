import { AppFrame } from "@/components/app-frame";
import { MetaAdsOverviewBody } from "@/components/meta-ads-views";
import { MetaTabs } from "@/components/meta-ads";
import type { MetaAdsRollup, MetaTotals } from "@/lib/meta-ads-rollup";
import { MetaAdsRetention } from "@/components/meta-ads-retention";
import { Shell } from "@/components/shell";
import type { RetentionAd, RetentionComparison } from "@/lib/meta-ads-retention";

export const metadata = { title: "Video performance preview · Mad Factory" };

/** Fictional component-gallery data: safe to use in visual reviews without exposing account results. */
function sample(index: number, name: string, spend: number, purchases: number, plays: number, checkpoints: number[], average: number): RetentionAd {
  return {
    adId: `sample-${index}`,
    name,
    adsetId: index < 3 ? "batch-a" : "batch-b",
    adsetName: index < 3 ? "Test batch A" : "Test batch B",
    status: index < 3 ? "ACTIVE" : "PAUSED",
    thumbnailUrl: null,
    mediaSha256: null,
    since: "2026-10-01",
    until: "2026-10-07",
    fetchedAt: "2026-10-08T12:00:00Z",
    currency: "USD",
    accountTimezone: "UTC",
    attribution: "7d_click_1d_view",
    hasData: true,
    videoPlays: plays,
    avgWatchSeconds: average,
    threeSecondViews: Math.round(plays * (0.3 + index / 30)),
    p25: checkpoints[0]!,
    p50: checkpoints[1]!,
    p75: checkpoints[2]!,
    p95: checkpoints[3]!,
    p100: checkpoints[4]!,
    thruplays: checkpoints[0]!,
    impressions: plays + 400,
    spend,
    linkClicks: 100 + index * 12,
    landingPageViews: 80 + index * 10,
    purchases,
    purchaseValue: purchases * 35,
    roas: (purchases * 35) / spend,
    // Fictional histogram shapes, not second-by-second samples.
    curve: index === 4 ? null : Array.from({ length: index === 3 ? 24 : 32 }, (_, bucket) => Number((100 * Math.exp(-bucket / (index === 2 ? 3.7 : index === 3 ? 5 : 2.8))).toFixed(1))),
  };
}

export default async function RetentionPreview({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const before = (await searchParams).before === "1";
  const data: RetentionComparison = {
    ranges: [{ key: "2026-10-01:2026-10-07", since: "2026-10-01", until: "2026-10-07" }],
    ads: [
      sample(1, "Opening question", 240, 12, 5000, [850, 400, 220, 150, 120], 8),
      sample(2, "Product demonstration", 180, 6, 3600, [820, 420, 260, 180, 150], 11),
      sample(3, "Customer story", 96, 3, 1900, [300, 130, 80, 40, 25], 6),
      sample(4, "Direct benefit", 60, 2, 1200, [190, 70, 40, 25, 20], 5),
    ],
  };

  const range = { since: "2026-10-01", until: "2026-10-07", days: 7, custom: true, label: "Oct 1 – Oct 7" };
  const totalsFor = (ad: RetentionAd): MetaTotals => ({ impressions: ad.impressions ?? 0, clicks: ad.linkClicks ?? 0, spend: ad.spend ?? 0, installs: 0, trials: 0, purchases: ad.purchases ?? 0 });
  const totals = data.ads.reduce(
    (sum, ad) => {
      const t = totalsFor(ad);
      for (const key of Object.keys(sum) as (keyof MetaTotals)[]) sum[key] += t[key];
      return sum;
    },
    { impressions: 0, clicks: 0, spend: 0, installs: 0, trials: 0, purchases: 0 },
  );
  const oldView: MetaAdsRollup & { since: string; until: string; lastRun: null } = {
    ...range,
    lastRun: null,
    campaigns: [],
    adsets: [],
    countries: [],
    days: [],
    totals,
    currency: "USD",
    ads: data.ads.map((ad) => ({
      id: ad.adId,
      name: ad.name,
      status: ad.status,
      campaignId: "demo-campaign",
      campaignName: "Demo campaign",
      adsetName: ad.adsetName,
      creative: null,
      attributes: {},
      totals: totalsFor(ad),
    })),
  };
  return (
    <AppFrame products={[{ slug: "demo", name: "Demo product" }]} current={{ slug: "demo", name: "Demo product" }} defaultCollapsed={false}>
      <Shell title="Meta ads" subtitle="Fictional component preview · compare attention and purchase results" tabs={<MetaTabs slug="demo" active={before ? "ads" : "video"} range={range} />}>
        {before ? <MetaAdsOverviewBody o={oldView} slug="demo" range={range} /> : <MetaAdsRetention data={data} />}
      </Shell>
    </AppFrame>
  );
}
