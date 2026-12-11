import assert from "node:assert/strict";
import { test } from "node:test";
import { createCollationRanker, shouldVerifyVanishedTopAds } from "./rank.ts";

test("verifies vanished top ads only when an active ScrapeCreators run hits maxAds", () => {
  assert.equal(shouldVerifyVanishedTopAds({ collector: "scrapecreators", status: "ACTIVE", adsSeen: 250, maxAds: 250 }), true);
  assert.equal(shouldVerifyVanishedTopAds({ collector: "scrapecreators", adsSeen: 250, maxAds: 250 }), true);
  assert.equal(shouldVerifyVanishedTopAds({ collector: "scrapecreators", status: "ACTIVE", adsSeen: 249, maxAds: 250 }), false);
  assert.equal(shouldVerifyVanishedTopAds({ collector: "scrapecreators", status: "ALL", adsSeen: 250, maxAds: 250 }), false);
  assert.equal(shouldVerifyVanishedTopAds({ collector: "playwright", status: "ACTIVE", adsSeen: 250, maxAds: 250 }), false);
});

test("createCollationRanker assigns dense card ranks per unique collation", () => {
  const rankOf = createCollationRanker();
  assert.equal(rankOf({ externalId: "ad-1", collationId: "c1" }), 1);
  assert.equal(rankOf({ externalId: "ad-2", collationId: "c1" }), 1);
  assert.equal(rankOf({ externalId: "ad-3", collationId: "c1" }), 1);
  assert.equal(rankOf({ externalId: "ad-4", collationId: "c2" }), 2);
  assert.equal(rankOf({ externalId: "ad-5", collationId: null }), 3);
  assert.equal(rankOf({ externalId: "ad-6", collationId: null }), 4);
  assert.equal(rankOf({ externalId: "ad-7", collationId: "c1" }), 1);
  assert.equal(rankOf({ externalId: "ad-8", collationId: "c3" }), 5);
});
