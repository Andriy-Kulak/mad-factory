import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRetentionComparison, filterRetentionAds, initialRetentionSelection, retentionCurvePoints, type RetentionSnapshot } from "./meta-ads-retention.ts";

const snapshot = (patch: Partial<RetentionSnapshot> = {}): RetentionSnapshot => ({
  ad_id: "ad-one",
  creative_id: "creative-one",
  since: "2026-10-01",
  until: "2026-10-07",
  fetched_at: "2026-10-08T12:00:00Z",
  currency: "USD",
  account_timezone: "UTC",
  insights: [],
  ...patch,
});

const build = (rows: RetentionSnapshot[]) =>
  buildRetentionComparison(
    rows,
    [{ id: "ad-one", name: "Opening A", adset_id: "set-one", status: "PAUSED", effective_status: null }],
    [{ id: "set-one", name: "Test batch" }],
    [{ id: "creative-one", thumbnail_url: "https://example.test/thumb.jpg", sha256: "abc" }],
  );

test("retention picks one overlapping conversion alias and preserves zero versus unavailable", () => {
  const result = build([
    snapshot({
      insights: [
        {
          impressions: "0",
          spend: "0",
          inline_link_clicks: "0",
          actions: [
            { action_type: "purchase", value: "4" },
            { action_type: "omni_purchase", value: "4" },
            { action_type: "landing_page_view", value: "0" },
            { action_type: "omni_landing_page_view", value: "9" },
          ],
          action_values: [
            { action_type: "purchase", value: "80" },
            { action_type: "omni_purchase", value: "80" },
          ],
          video_play_actions: [{ action_type: "video_view", value: "0" }],
        },
      ],
    }),
  ]).ads[0]!;
  assert.equal(result.purchases, 4);
  assert.equal(result.purchaseValue, 80);
  assert.equal(result.landingPageViews, 0);
  assert.equal(result.spend, 0);
  assert.equal(result.videoPlays, 0);
  assert.equal(result.avgWatchSeconds, null);
  assert.equal(result.p50, null);
  assert.equal(result.hasData, true);
});

test("retention keeps exact windows and raw histogram bins independent", () => {
  const raw = [100, 80, 41, 12, 3];
  const result = build([
    snapshot({ insights: [{ video_avg_time_watched_actions: [{ action_type: "video_view", value: "7" }], video_play_curve_actions: [{ action_type: "video_view", value: raw }] }] }),
    snapshot({ since: "2026-09-01", until: "2026-09-07", insights: [{ video_avg_time_watched_actions: [{ action_type: "video_view", value: "3" }] }] }),
  ]);
  assert.deepEqual(
    result.ranges.map((range) => range.key),
    ["2026-10-01:2026-10-07", "2026-09-01:2026-09-07"],
  );
  assert.deepEqual(
    result.ads.map((ad) => ad.avgWatchSeconds),
    [7, 3],
  );
  assert.deepEqual(result.ads[0]!.curve, raw);
  assert.equal(result.ads[1]!.curve, null);
  assert.deepEqual(raw, [100, 80, 41, 12, 3]);
});

test("retention preserves empty responses and snapshot creative identity", () => {
  const result = build([snapshot()]).ads[0]!;
  assert.equal(result.hasData, false);
  assert.equal(result.spend, null);
  assert.equal(result.purchases, null);
  assert.equal(result.name, "Opening A");
  assert.equal(result.adsetName, "Test batch");
  assert.equal(result.thumbnailUrl, "https://example.test/thumb.jpg");
  assert.equal(result.mediaSha256, "abc");
  assert.equal(result.status, "PAUSED");
  assert.equal(result.accountTimezone, "UTC");
  assert.equal(build([snapshot({ creative_id: "previous-creative" })]).ads[0]!.thumbnailUrl, null);
});

test("invalid histogram values stay unavailable without shifting bucket indexes", () => {
  const result = build([snapshot({ insights: [{ video_play_curve_actions: [{ action_type: "video_view", value: [100, "missing", 12] }] }] })]);
  assert.equal(result.ads[0]!.curve, null);
});

test("watch curves preserve native percentages, zeroes, non-monotonic bins and unequal lengths", () => {
  assert.deepEqual(retentionCurvePoints({ curve: [100, 40, 42, 0] }), [
    { bucket: 0, rate: 100 },
    { bucket: 1, rate: 40 },
    { bucket: 2, rate: 42 },
    { bucket: 3, rate: 0 },
  ]);
  assert.deepEqual(retentionCurvePoints({ curve: [80, 20] }), [
    { bucket: 0, rate: 80 },
    { bucket: 1, rate: 20 },
  ]);
  assert.deepEqual(retentionCurvePoints({ curve: null }), []);
});

test("retention filters exact ranges and ad sets without combining data", () => {
  const data = build([snapshot(), snapshot({ since: "2026-09-01", until: "2026-09-07" })]).ads;
  assert.equal(filterRetentionAds(data, "2026-10-01:2026-10-07", "*").length, 1);
  assert.equal(filterRetentionAds(data, "2026-10-01:2026-10-07", "set-one").length, 1);
  assert.equal(filterRetentionAds(data, "2026-10-01:2026-10-07", "different-set").length, 0);
  assert.equal(filterRetentionAds(data, "missing-range", "*").length, 0);
});

test("initial retention selection deduplicates valid visible data and preserves an explicit empty selection", () => {
  const base = build([snapshot({ insights: [{ spend: "10" }] })]).ads[0]!;
  const ads = [base, { ...base, adId: "ad-two", spend: 20 }, { ...base, adId: "ad-three", hasData: false, spend: 100 }];
  assert.deepEqual(initialRetentionSelection(ads), ["ad-two", "ad-one"]);
  assert.deepEqual(initialRetentionSelection(ads, " ad-one,ad-one,missing,ad-three,ad-two "), ["ad-one", "ad-two"]);
  assert.deepEqual(initialRetentionSelection(ads, ""), []);
  assert.deepEqual(initialRetentionSelection(ads, "missing-one,missing-two,missing-three"), []);
  assert.deepEqual(
    initialRetentionSelection(
      ads.filter((ad) => ad.adId === "ad-two"),
      "ad-one,ad-two",
    ),
    ["ad-two"],
  );
  assert.equal(initialRetentionSelection([...ads, ...[4, 5, 6].map((index) => ({ ...base, adId: `ad-${index}` }))], "ad-4,ad-5,ad-6,ad-one").length, 3);
});
