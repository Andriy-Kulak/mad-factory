import { test } from "node:test";
import assert from "node:assert/strict";
import { retentionRange } from "../db/meta-ads-retention.ts";
import { accountRetentionParams, completedRetentionRange, retentionInsights, retentionParams, videoRetentionRows } from "./retention.ts";

const since = "2026-10-01";
const until = "2026-10-07";

test("scheduled comparisons use seven completed account-local days, including across daylight savings", () => {
  assert.deepEqual(completedRetentionRange("America/Los_Angeles", new Date("2026-11-02T01:00:00Z")), { since: "2026-10-25", until: "2026-10-31" });
  const params = accountRetentionParams(since, until);
  assert.equal(params.level, "ad");
  assert.equal("time_increment" in params, false);
  assert.equal(params.use_unified_attribution_setting, true);
});

test("scheduled snapshots keep exact responses, exclude image ads and ads outside the mirrored account, and preserve missing video responses", () => {
  const curve = [{ action_type: "video_view", value: [100, 24, 0] }];
  const insight = { ad_id: "ad-one", date_start: since, date_stop: until, video_play_curve_actions: curve, video_play_actions: [{ action_type: "video_view", value: "5" }] };
  const ads = [
    { id: "ad-one", creative_id: "video-one" },
    { id: "ad-two", creative_id: "video-two" },
    { id: "image", creative_id: "still" },
  ];
  const context = { productId: "product-one", accountId: "account-one", currency: "USD", timezone: "UTC", since, until, fetchedAt: "2026-10-08T12:00:00Z" };
  const rows = videoRetentionRows([insight, { ...insight, ad_id: "unmirrored" }], ads, new Set(["video-one", "video-two"]), context);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0]!.insights, [insight]);
  assert.deepEqual(rows[1]!.insights, []);
  assert.equal(rows[0]!.product_id, context.productId);
  assert.equal(rows[0]!.creative_id, "video-one");
  assert.equal(rows[0]!.account_timezone, "UTC");
  assert.throws(() => videoRetentionRows([{ ...insight, date_stop: since }], ads, new Set(), context));
  assert.throws(() => videoRetentionRows([insight, insight], ads, new Set(), context));
});

test("retention uses a single explicit range with ad-set attribution, never daily aggregation", () => {
  const params = retentionParams(since, until);
  assert.deepEqual(JSON.parse(params.time_range), { since, until });
  assert.equal(params.use_unified_attribution_setting, true);
  assert.equal("time_increment" in params, false);
  for (const metric of ["video_play_curve_actions", "video_avg_time_watched_actions", "video_play_actions", "attribution_setting", "action_values"])
    assert.ok(params.fields.split(",").includes(metric));
  for (const dates of [
    ["2026-02-30", until],
    ["2026-2-01", until],
    [until, since],
    ["", until],
  ])
    assert.throws(() => retentionRange(dates[0]!, dates[1]!));
});

test("retention preserves raw histogram buckets, missing metrics and no-data responses", () => {
  const data = [{ ad_id: "ad-one", date_start: since, date_stop: until, video_play_curve_actions: [{ action_type: "video_view", value: [100, 70, 40, 10] }] }];
  assert.deepEqual(retentionInsights({ data }, "ad-one", since, until), data);
  assert.deepEqual(retentionInsights({ data: [] }, "ad-one", since, until), []);
  assert.equal("video_avg_time_watched_actions" in data[0]!, false);
});

test("retention rejects different ad/date windows and partial or multiple range responses", () => {
  const row = { ad_id: "ad-one", date_start: since, date_stop: until };
  for (const response of [{}, { data: [row, row] }, { data: [row], paging: { next: "more" } }, { data: [{ ...row, ad_id: "ad-two" }] }, { data: [{ ...row, date_stop: "2026-10-06" }] }])
    assert.throws(() => retentionInsights(response, "ad-one", since, until));
});
