import { test } from "node:test";
import assert from "node:assert/strict";
import { autoDays, insightParams, syncAccount } from "./sync.ts";
import type { MetaAdsClient } from "./client.ts";
import type { TrackedSourceRow } from "../db/types.ts";
import type { ApiObject } from "./types.ts";

test("regular sync requests independent exact-window video comparisons even on a one-day daily backfill", async () => {
  const calls: { path: string; params: ApiObject }[] = [];
  const client = {
    get: async () => ({ currency: "USD", timezone_name: "UTC" }),
    getAll: async (path: string, params: ApiObject) => {
      calls.push({ path, params });
      if (path.endsWith("/campaigns")) return [{ id: "campaign" }];
      if (path.endsWith("/adsets")) return [{ id: "set", campaign_id: "campaign" }];
      if (path.endsWith("/ads")) return [{ id: "video-ad", adset_id: "set", creative: { id: "creative", video_id: "video" } }];
      return [];
    },
  } as unknown as MetaAdsClient;
  const source = { source: "meta_ads", kind: "ad_account", value: "act_123", id: "source", product_id: "product", config: {} } as TrackedSourceRow;
  const stats = await syncAccount(client, source, { days: 1, dryRun: true, now: new Date("2026-10-08T12:00:00Z"), log: () => {} });
  const rangeCalls = calls.filter((call) => call.path.endsWith("/insights") && !("time_increment" in call.params));
  assert.equal(rangeCalls.length, 1);
  assert.deepEqual(JSON.parse(String(rangeCalls[0]!.params.time_range)), { since: "2026-10-01", until: "2026-10-07" });
  assert.equal(rangeCalls[0]!.params.level, "ad");
  assert.equal(rangeCalls[0]!.params.use_unified_attribution_setting, true);
  assert.equal(stats.retentionRows, 1);
  assert.equal(stats.days, 1);
});

test("autoDays uses account-local Monday refresh and defaults to 28 days", () => {
  assert.equal(autoDays(null, new Date("2026-10-05T12:00:00Z"), "UTC"), 28);
  assert.equal(autoDays("2026-10-04T12:00:00Z", new Date("2026-10-05T12:00:00Z"), "UTC"), 28);
});

test("autoDays widens for missed days but stays between seven and twenty-eight", () => {
  assert.equal(autoDays("2026-10-01T12:00:00Z", new Date("2026-10-03T12:00:00Z"), "UTC"), 7);
  assert.equal(autoDays("2026-09-25T12:00:00Z", new Date("2026-10-03T12:00:00Z"), "UTC"), 9);
  assert.equal(autoDays("2026-08-01T12:00:00Z", new Date("2026-10-03T12:00:00Z"), "UTC"), 28);
});

test("autoDays evaluates Monday in the account time zone", () => {
  assert.equal(autoDays("2026-10-04T12:00:00Z", new Date("2026-10-05T01:00:00Z"), "America/Los_Angeles"), 7);
});

test("daily video histograms and averages are requested without country breakdowns", () => {
  const daily = insightParams("2026-01-01", "2026-01-07");
  const country = insightParams("2026-01-01", "2026-01-07", "country");
  for (const field of ["video_play_actions", "video_avg_time_watched_actions", "video_play_curve_actions", "video_p75_watched_actions", "video_p95_watched_actions"]) {
    assert.ok(daily.fields.split(",").includes(field), `${field} requested for daily metrics`);
    assert.ok(!country.fields.split(",").includes(field), `${field} excluded from country metrics`);
  }
  assert.equal(daily.time_increment, 1);
  assert.equal(country.breakdowns, "country");
  assert.deepEqual(JSON.parse(daily.time_range), { since: "2026-01-01", until: "2026-01-07" });
});
