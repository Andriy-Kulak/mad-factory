import "server-only";
import { loadVideoComparison } from "../../src/db/meta-ads-retention.ts";

/** Stored data only, shared with the CLI; the web host never calls Meta. */
export const getMetaAdsRetention = loadVideoComparison;
