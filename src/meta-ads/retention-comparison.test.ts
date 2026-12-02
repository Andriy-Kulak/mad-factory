import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRetentionComparison,
  retentionSignals,
  scopeRetentionComparison,
  retentionComparisonReport,
  formatRetentionComparison,
  SIGNAL_DEFINITIONS,
  RETENTION_LIMITATIONS,
  type RetentionAd,
} from "./retention-comparison.ts";

const ad = (patch: Partial<RetentionAd> = {}): RetentionAd => ({
  ...buildRetentionComparison(
    [{ ad_id: "ad-one", creative_id: null, since: "2026-10-01", until: "2026-10-07", fetched_at: "2026-10-08T12:00:00Z", currency: "USD", account_timezone: "UTC", insights: [{}] }],
    [],
    [],
    [],
  ).ads[0]!,
  name: "Opening A",
  adsetId: "set-one",
  adsetName: "Batch A",
  videoPlays: 200,
  threeSecondViews: 80,
  p25: 50,
  p50: 20,
  p100: 10,
  impressions: 1000,
  linkClicks: 40,
  purchases: 4,
  spend: 80,
  ...patch,
});

test("shared retention signals use exact denominators and percentage units", () => {
  assert.deepEqual(retentionSignals(ad()), { hookRate: 40, middleHoldRate: 40, completionRate: 5, linkCtr: 4, purchasePerClick: 10, cpa: 20 });
  assert.match(SIGNAL_DEFINITIONS.hookRate, /video starts/);
  assert.match(SIGNAL_DEFINITIONS.middleHoldRate, /50% watches ÷ 25% watches/);
  assert.match(SIGNAL_DEFINITIONS.purchasePerClick, /directional ratio, not a tracked click-cohort conversion rate/);
  assert.ok(RETENTION_LIMITATIONS.some((line) => line.includes("not a click-only conversion rate")));
});

test("shared retention signals preserve measured zero and reject missing or zero denominators", () => {
  assert.deepEqual(retentionSignals(ad({ threeSecondViews: 0, p50: 0, p100: 0, linkClicks: 0, purchases: 0, spend: 0 })), {
    hookRate: 0,
    middleHoldRate: 0,
    completionRate: 0,
    linkCtr: 0,
    purchasePerClick: null,
    cpa: null,
  });
  assert.deepEqual(retentionSignals(ad({ videoPlays: 0, p25: null, impressions: null, linkClicks: null, purchases: null })), {
    hookRate: null,
    middleHoldRate: null,
    completionRate: null,
    linkCtr: null,
    purchasePerClick: null,
    cpa: null,
  });
  assert.equal(retentionSignals(ad({ spend: 0 })).cpa, 0);
  assert.equal(retentionSignals(ad({ threeSecondViews: null })).hookRate, null);
});

test("comparison scopes intersect exact dates, selected ad sets and selected ads without a row limit", () => {
  const ads = Array.from({ length: 12 }, (_, index) => ad({ adId: `ad-${index}`, adsetId: index < 6 ? "set-one" : "set-two" }));
  ads.push(ad({ adId: "previous-window", since: "2026-09-01", until: "2026-09-07" }));
  const range = { since: "2026-10-01", until: "2026-10-07" };
  assert.equal(scopeRetentionComparison(ads, range).length, 12);
  assert.equal(scopeRetentionComparison(ads, { ...range, adsetIds: ["set-one", "set-two"] }).length, 12);
  assert.deepEqual(
    scopeRetentionComparison(ads, { ...range, adsetIds: ["set-one"], adIds: ["ad-1", "ad-10"] }).map((row) => row.adId),
    ["ad-1"],
  );
  assert.equal(scopeRetentionComparison(ads, { ...range, adIds: ["previous-window"] }).length, 0);
});

test("JSON and named CLI table share metrics and surface mixed comparison contexts", () => {
  const ads = [ad(), ad({ adId: "ad-two", name: "Opening | B", currency: "EUR", attribution: "1d_click" })];
  const report = retentionComparisonReport(ads);
  assert.deepEqual(report.ads[0]!.signals, retentionSignals(ads[0]!));
  assert.deepEqual(report.definitions, SIGNAL_DEFINITIONS);
  assert.deepEqual(report.limitations, RETENTION_LIMITATIONS);
  assert.equal(report.mixedContexts, true);
  const table = formatRetentionComparison(ads);
  assert.match(table, /Opening A/);
  assert.match(table, /Opening \\?\| B/);
  assert.match(table, /USD 80.00/);
  assert.match(table, /EUR 80.00/);
  assert.match(table, /Different attribution settings/);
  assert.match(formatRetentionComparison([]), /No stored snapshots match/);
});
