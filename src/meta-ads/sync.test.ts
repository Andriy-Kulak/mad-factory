import { test } from "node:test";
import assert from "node:assert/strict";
import { autoDays, insightParams, syncAccount } from "./sync.ts";
import type { MetaAdsClient } from "./client.ts";
import type { TrackedSourceRow } from "../db/types.ts";
import type { ApiObject } from "./types.ts";

test("call ceiling on retention preserves fetched daily metrics and records a failed run without claiming snapshot freshness", async () => {
  const originalFetch = globalThis.fetch;
  const previousEnv = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY };
  const writes: { table: string; body: unknown }[] = [];
  process.env.SUPABASE_URL = "https://database.example.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fictional-test-key";
  globalThis.fetch = (async (input, init) => {
    const table = new URL(String(input)).pathname.split("/").pop()!;
    const body = JSON.parse(String(init?.body ?? "null"));
    writes.push({ table, body });
    return new Response(init?.method === "POST" && table === "scrape_runs" ? JSON.stringify({ id: "run-one" }) : null, {
      status: init?.method === "POST" && table === "scrape_runs" ? 201 : 204,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const client = {
      get: async () => ({ currency: "USD", timezone_name: "UTC" }),
      getAll: async (path: string, params: ApiObject) => {
        if (path.endsWith("/campaigns")) return [{ id: "campaign" }];
        if (path.endsWith("/adsets")) return [{ id: "set", campaign_id: "campaign" }];
        if (path.endsWith("/ads")) return [{ id: "video-ad", adset_id: "set", creative: { id: "creative", video_id: "video" } }];
        if (!("time_increment" in params)) throw new Error("call ceiling reached");
        return [{ ad_id: "video-ad", campaign_id: "campaign", adset_id: "set", date_start: "2026-10-08", spend: "12", impressions: "100", country: "US" }];
      },
    } as unknown as MetaAdsClient;
    const source = { source: "meta_ads", kind: "ad_account", value: "act_123", id: "source", product_id: "product", config: {} } as TrackedSourceRow;
    await assert.rejects(syncAccount(client, source, { days: 1, dryRun: false, now: new Date("2026-10-08T12:00:00Z"), log: () => {} }), /call ceiling reached/);
    const daily = writes.find((write) => write.table === "meta_ads_ad_daily")!.body as { spend: number }[];
    assert.equal(daily[0]!.spend, 12);
    assert.ok(writes.some((write) => write.table === "meta_ads_ad_daily_breakdowns"));
    assert.ok(!writes.some((write) => write.table === "meta_ads_video_retention" || write.table === "tracked_sources"));
    assert.ok(writes.some((write) => write.table === "scrape_runs" && (write.body as ApiObject).status === "error"));
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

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
