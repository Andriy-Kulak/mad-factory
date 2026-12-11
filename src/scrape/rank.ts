export interface VanishedCheckOptions {
  collector: string;
  status?: string | null;
  adsSeen: number;
  maxAds: number;
}

/** When an active ScrapeCreators run hits maxAds, verify previously top-ranked ads that vanished instead of sweeping every unseen ad. */
export function shouldVerifyVanishedTopAds({ collector, status, adsSeen, maxAds }: VanishedCheckOptions): boolean {
  return collector === "scrapecreators" && (status ?? "ACTIVE").trim().toUpperCase() === "ACTIVE" && adsSeen >= maxAds;
}

/**
 * Dense 1-based card rank for one scrape run: ads sharing a collation_id share the rank of the first ad seen in
 * that collation, matching Meta Ad Library's collapsed card positions.
 */
export function createCollationRanker(): (ad: { externalId: string; collationId: string | null }) => number {
  const ranks = new Map<string, number>();
  return (ad) => {
    const key = ad.collationId ? `c:${ad.collationId}` : `a:${ad.externalId}`;
    const existing = ranks.get(key);
    if (existing != null) return existing;
    const next = ranks.size + 1;
    ranks.set(key, next);
    return next;
  };
}
