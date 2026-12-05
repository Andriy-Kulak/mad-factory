"use client";

import { useMemo, useState } from "react";
import { Card, Stat, Badge, Button, Empty, NameCell, Pair } from "./ui";
import { DataTable, type Column } from "./data-table";
import { useUrlState } from "./controls";
import { moneyFmt, shortDay } from "./meta-ads";
import {
  filterRetentionAds,
  initialRetentionSelection,
  retentionCurvePoints,
  retentionSignals,
  retentionComparisonReport,
  SIGNAL_DEFINITIONS,
  type RetentionAd,
  type RetentionComparison,
} from "@/lib/meta-ads-retention";
import { fmtDateTime } from "@/lib/format";

const colors = ["#6850b5", "#167796", "#b36719"];
const count = (n: number | null) => (n == null ? "–" : n.toLocaleString("en-US"));
const ratio = (a: number | null, b: number | null) => (a == null || b == null || b <= 0 ? null : (100 * a) / b);
const percent = (n: number | null) => (n == null ? "–" : `${n.toFixed(1)}%`);
const checkpointKeys = ["p25", "p50", "p75", "p95", "p100"] as const;
const progress = [25, 50, 75, 95, 100];

function WatchCurve({ ads, compact = false }: { ads: RetentionAd[]; compact?: boolean }) {
  const width = compact ? 320 : 790;
  const series = ads.map(retentionCurvePoints);
  const maxBucket = Math.max(1, ...series.map((points) => points.length - 1));
  const ticks = [...new Set([0, 1, 2, 3, 4].map((part) => Math.round((part * maxBucket) / 4)))];
  const x = (bucket: number) => 48 + (bucket / maxBucket) * (width - 90);
  const y = (rate: number) => 220 - rate * 1.9;
  return (
    <div className={compact ? "@min-[640px]:hidden" : "hidden @min-[640px]:block"}>
      <svg viewBox={`0 0 ${width} 250`} role="img" aria-label="Watch curve comparison: Meta retention percentage by raw histogram bucket, not seconds" className="w-full max-h-[340px]">
        <title>Overlaid watch curves for selected ads</title>
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line x1="48" x2={width - 42} y1={y(tick)} y2={y(tick)} stroke="var(--line-2)" />
            <text x="36" y={y(tick) + 4} textAnchor="end" fill="var(--fg-3)" fontSize={compact ? 12 : 14}>
              {tick}%
            </text>
          </g>
        ))}
        {ticks.map((tick) => (
          <text key={tick} x={x(tick)} y="242" textAnchor="middle" fill="var(--fg-3)" fontSize={compact ? 12 : 14}>
            {tick}
          </text>
        ))}
        {ads.map((ad, index) => (
          <g key={ad.adId}>
            <path
              d={series[index]!.map((point, i) => `${i ? "L" : "M"}${x(point.bucket)},${y(point.rate)}`).join(" ")}
              fill="none"
              stroke={colors[index]}
              strokeWidth="2.5"
              strokeDasharray={index === 1 ? "7 4" : index === 2 ? "2 3" : undefined}
            />
            {series[index]!.map((point) => (
              <circle key={point.bucket} cx={x(point.bucket)} cy={y(point.rate)} r="3" fill={colors[index]}>
                <title>{`${ad.name}: ${percent(point.rate)} at Meta bucket ${point.bucket}`}</title>
              </circle>
            ))}
          </g>
        ))}
      </svg>
      <p className="text-center text-[12px] text-fg-3">Meta retention bucket · not seconds or percentage of video</p>
    </div>
  );
}

/** Watch checkpoints use known video progress. Raw histogram bins are deliberately not presented as seconds. */
function WatchChart({ ads, compact = false }: { ads: RetentionAd[]; compact?: boolean }) {
  const width = compact ? 320 : 790;
  const yMax = Math.max(100, ...ads.flatMap((ad) => checkpointKeys.map((k) => ratio(ad[k], ad.videoPlays) ?? 0)));
  const x = (v: number) => 48 + (v / 100) * (width - 90);
  const y = (v: number) => 220 - (v / yMax) * 190;
  return (
    <div className={compact ? "@min-[640px]:hidden" : "hidden @min-[640px]:block"}>
      <svg viewBox={`0 0 ${width} 250`} role="img" aria-label="Watch checkpoint comparison: percentage of video starts reaching each percentage of the video" className="w-full max-h-[300px]">
        <title>Watch checkpoints for selected ads</title>
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line x1="48" x2={width - 42} y1={y(tick)} y2={y(tick)} stroke="var(--line-2)" />
            <text x="36" y={y(tick) + 4} textAnchor="end" fill="var(--fg-3)" fontSize={compact ? 12 : 14}>
              {tick}%
            </text>
          </g>
        ))}
        {[0, ...progress]
          .filter((tick) => !compact || tick !== 95)
          .map((tick) => (
            <text key={tick} x={x(tick)} y="242" textAnchor="middle" fill="var(--fg-3)" fontSize={compact ? 12 : 14}>
              {tick}%
            </text>
          ))}
        {ads.map((ad, index) => {
          const points = [{ progress: 0, rate: ad.videoPlays && ad.videoPlays > 0 ? 100 : null }, ...checkpointKeys.map((k, i) => ({ progress: progress[i]!, rate: ratio(ad[k], ad.videoPlays) }))];
          // A missing checkpoint breaks the line instead of inventing a measurement.
          const path = points.map((p, i) => (p.rate == null ? "" : `${i === 0 || points[i - 1]?.rate == null ? "M" : "L"}${x(p.progress)},${y(p.rate)}`)).join(" ");
          return (
            <g key={ad.adId}>
              <path d={path} fill="none" stroke={colors[index]} strokeWidth="2.5" strokeDasharray={index === 1 ? "7 4" : index === 2 ? "2 3" : undefined} />
              {points
                .filter((p) => p.rate != null)
                .map((p) => (
                  <circle key={p.progress} cx={x(p.progress)} cy={y(p.rate!)} r="4" fill={colors[index]}>
                    <title>{`${ad.name}: ${percent(p.rate)} at ${p.progress}% of video`}</title>
                  </circle>
                ))}
            </g>
          );
        })}
      </svg>
      <p className="text-center text-[12px] text-fg-3">Video progress · different ads may have different lengths</p>
    </div>
  );
}

export function MetaAdsRetention({ data, initial = {} }: { data: RetentionComparison; initial?: { range?: string; adset?: string; compare?: string } }) {
  const [chart, setChart] = useState<"curve" | "checkpoints">("curve");
  const [rangeKey, setRange] = useState(() => (data.ranges.some((r) => r.key === initial.range) ? initial.range! : (data.ranges[0]?.key ?? "")));
  const [adset, setAdset] = useState(() => (data.ads.some((a) => `${a.since}:${a.until}` === rangeKey && a.adsetId === initial.adset) ? initial.adset! : "*"));
  const filtered = useMemo(() => filterRetentionAds(data.ads, rangeKey, adset), [data.ads, rangeKey, adset]);
  const [selected, setSelected] = useState<string[]>(() => initialRetentionSelection(filterRetentionAds(data.ads, rangeKey, adset), initial.compare));
  const compared = filtered.filter((a) => selected.includes(a.adId)).sort((a, b) => selected.indexOf(a.adId) - selected.indexOf(b.adId));
  const query = new URLSearchParams({ range: rangeKey, adset, compare: compared.map((a) => a.adId).join(",") });
  useUrlState(`?${query}`);
  const rangeAds = data.ads.filter((a) => `${a.since}:${a.until}` === rangeKey);
  const adsets = [...new Map(rangeAds.flatMap((a) => (a.adsetId ? [[a.adsetId, a.adsetName] as const] : []))).entries()];
  const scope = (nextRange: string, nextSet: string) => {
    setRange(nextRange);
    setAdset(nextSet);
    const visible = filterRetentionAds(data.ads, nextRange, nextSet)
      .filter((a) => a.hasData)
      .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0));
    setSelected(visible.slice(0, 2).map((a) => a.adId));
  };
  const toggle = (id: string) => setSelected((ids) => (ids.includes(id) ? ids.filter((v) => v !== id) : ids.length < 3 ? [...ids, id] : ids));
  const currencies = [...new Set(filtered.map((a) => a.currency))];
  const homogeneous = currencies.length <= 1;
  const { money } = moneyFmt(currencies[0] ?? "USD");
  const cash = (n: number | null, currency: string) => (n == null ? "–" : moneyFmt(currency).money(n));
  const spend = filtered.reduce((sum, a) => sum + (a.spend ?? 0), 0);
  const purchases = filtered.reduce((sum, a) => sum + (a.purchases ?? 0), 0);
  const spendCoverage = filtered.filter((a) => a.hasData && a.spend != null).length;
  const purchaseCoverage = filtered.filter((a) => a.hasData && a.purchases != null).length;
  const contextMismatch = new Set(filtered.filter((a) => a.hasData).map((a) => `${a.currency}:${a.accountTimezone}:${a.attribution}`)).size > 1;
  const exportData = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            range: rangeKey,
            ...retentionComparisonReport(compared),
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "ad-performance-comparison.json";
    link.click();
    URL.revokeObjectURL(url);
  };
  if (!data.ranges.length) return <Empty>No video performance snapshots yet. The next regular Meta sync will save a seven-day comparison, including watch curves and purchase results.</Empty>;
  const columns: Column[] = [
    { label: "Ad", sortable: true },
    { label: "Spend", align: "right" },
    { label: "Purchases", align: "right" },
    { label: "CPA", align: "right", firstDir: "asc", title: SIGNAL_DEFINITIONS.cpa },
    { label: "ROAS", align: "right" },
    { label: "Starts · avg watch", align: "right" },
    { label: "3s / starts", align: "right", title: "3-second video views divided by video starts; not impressions" },
    { label: "Middle hold", align: "right", title: SIGNAL_DEFINITIONS.middleHoldRate },
    { label: "Link CTR", align: "right", title: SIGNAL_DEFINITIONS.linkCtr },
    { label: "Purchases / clicks*", align: "right", title: SIGNAL_DEFINITIONS.purchasePerClick },
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12px] text-fg-3">
          Saved date range
          <select aria-label="Saved date range" className="control text-fg min-w-52" value={rangeKey} onChange={(e) => scope(e.target.value, "*")}>
            {data.ranges.map((r) => (
              <option key={r.key} value={r.key}>
                {shortDay(r.since)} – {shortDay(r.until)}, {r.until.slice(0, 4)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-fg-3">
          Ad set
          <select aria-label="Ad set" className="control text-fg min-w-48 max-w-80" value={adsets.some(([id]) => id === adset) ? adset : "*"} onChange={(e) => scope(rangeKey, e.target.value)}>
            <option value="*">All ad sets</option>
            {adsets.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto text-[12px] text-fg-3">
          {filtered.length} ads · {filtered.filter((a) => a.hasData).length} with performance
        </div>
      </div>
      <p className="text-[12px] text-fg-3">Exact saved dates, not live data. Regular Meta syncs save the last seven completed days in each account’s time zone; fetched times appear below.</p>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <Stat label="Spend in this view" value={!spendCoverage ? "–" : homogeneous ? money(spend) : "Mixed currencies"} hint="Same saved dates for every ad" />
        </Card>
        <Card>
          <Stat label="Reported purchases" value={purchaseCoverage ? count(purchases) : "–"} hint={`${purchaseCoverage} of ${filtered.length} ads report this metric`} />
        </Card>
        <Card>
          <Stat
            label="Cost per purchase"
            value={homogeneous && purchases > 0 && purchaseCoverage === filtered.length && spendCoverage === filtered.length ? money(spend / purchases) : "–"}
            hint={purchaseCoverage === filtered.length ? "Spend ÷ reported purchases" : "Purchase coverage is incomplete"}
          />
        </Card>
        <Card>
          <Stat label="Compare creatives" value={`${compared.length} / 3`} hint="Select ads in the table below" />
        </Card>
      </div>
      <Card className="@container p-4 sm:p-5">
        <div className="flex flex-wrap justify-between items-start gap-3 mb-3">
          <div>
            <h2 className="font-semibold text-[16px]">Where viewers drop off</h2>
            <p className="text-[12px] text-fg-3 mt-1">Overlay up to three ads. Compare attention with purchase results, not watch time alone.</p>
          </div>
          <Button variant="primary" disabled={!compared.length} onClick={exportData}>
            Export comparison
          </Button>
        </div>
        {contextMismatch ? (
          <p role="status" className="bg-warn-soft text-warn rounded p-3 text-[13px] mb-3">
            Ads in this view have different attribution settings, currencies or account time zones. Treat this as a directional comparison.
          </p>
        ) : null}
        {compared.length ? (
          <>
            <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Chart type">
              <Button className={chart === "curve" ? "!bg-accent-soft" : ""} aria-pressed={chart === "curve"} onClick={() => setChart("curve")}>
                Watch curve
              </Button>
              <Button className={chart === "checkpoints" ? "!bg-accent-soft" : ""} aria-pressed={chart === "checkpoints"} onClick={() => setChart("checkpoints")}>
                Watch checkpoints
              </Button>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 mb-3" aria-label="Chart legend">
              {compared.map((ad, i) => (
                <span key={ad.adId} className="text-[12px] flex items-center gap-2">
                  <svg width="24" height="8" aria-hidden="true">
                    <line x1="0" x2="24" y1="4" y2="4" stroke={colors[i]} strokeWidth="3" strokeDasharray={i === 1 ? "7 4" : i === 2 ? "2 3" : undefined} />
                  </svg>
                  {ad.name}
                </span>
              ))}
            </div>
            {chart === "curve" ? (
              <>
                {compared.some((ad) => ad.curve?.length) ? (
                  <>
                    <WatchCurve ads={compared} compact />
                    <WatchCurve ads={compared} />
                  </>
                ) : (
                  <div role="status" className="py-14 text-center text-[13px] text-fg-3">
                    No watch curves returned for these ads. Choose watch checkpoints for the available measurements.
                  </div>
                )}
                {compared.some((ad) => !ad.curve?.length) && (
                  <p role="status" className="text-[12px] text-fg-3 mt-2">
                    Watch curve unavailable:{" "}
                    {compared
                      .filter((ad) => !ad.curve?.length)
                      .map((ad) => ad.name)
                      .join(", ")}
                    . Missing curves are not zero performance.
                  </p>
                )}
              </>
            ) : (
              <>
                <WatchChart ads={compared} compact />
                <WatchChart ads={compared} />
              </>
            )}
            <div className="grid md:grid-cols-3 gap-3 mt-3">
              {compared.map((ad, i) => (
                <div key={ad.adId} className="rounded border border-line-2 p-3 min-w-0" style={{ borderTop: `3px solid ${colors[i]}` }}>
                  <NameCell name={ad.name} sub={ad.adsetName} thumb={ad.thumbnailUrl} />
                  <div className="flex flex-wrap gap-x-5 gap-y-2 mt-3 text-[12px]">
                    <span>
                      3s / starts <strong className="num block">{percent(ratio(ad.threeSecondViews, ad.videoPlays))}</strong>
                    </span>
                    <span>
                      Middle hold <strong className="num block">{percent(retentionSignals(ad).middleHoldRate)}</strong>
                    </span>
                    <span>
                      Avg watch <strong className="num block">{ad.avgWatchSeconds == null ? "–" : `${ad.avgWatchSeconds}s`}</strong>
                    </span>
                    <span>
                      Purchases <strong className="num block">{count(ad.purchases)}</strong>
                    </span>
                    <span>
                      CPA <strong className="num block">{cash(ad.purchases && ad.spend != null ? ad.spend / ad.purchases : null, ad.currency)}</strong>
                    </span>
                    <span>
                      ROAS <strong className="num block">{ad.roas == null ? "–" : `${ad.roas.toFixed(2)}×`}</strong>
                    </span>
                  </div>
                  <div className="mt-3 text-[11px] text-fg-3">
                    {(ad.purchases ?? 0) < 10 ? <Badge tone="warn">Limited purchase evidence</Badge> : <Badge tone="neutral">{count(ad.videoPlays)} starts</Badge>}
                    <p className="mt-2">
                      {ad.attribution ?? "Attribution unavailable"} · {ad.accountTimezone}
                    </p>
                    <p>Fetched {fmtDateTime(ad.fetchedAt)}</p>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="py-14 text-center text-[13px] text-fg-3">Select up to three ads below to compare their watch checkpoints.</div>
        )}
        <p className="text-[11px] text-fg-3 mt-4">
          {chart === "curve"
            ? "Curves show Meta’s raw histogram percentages in bucket order. Buckets are not timestamps and may not represent equal video progress across ads; use checkpoints for a known progress comparison. No second-by-second data is inferred."
            : "Lines connect measured checkpoints, not second-by-second retention. Different ads may have different lengths."}{" "}
          Counts can include repeat plays. “–” means unavailable. Raw histograms are included in the export.
        </p>
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="font-semibold text-[15px] mb-3">What can we learn?</h2>
        <div className="grid md:grid-cols-3 gap-5 text-[12px] text-fg-2">
          <div>
            <h3 className="font-semibold text-fg mb-1">Opening · 3s / starts</h3>
            <p>Compare who stays for the first three seconds. A lower rate gives you a reason to test the opening frame or promise.</p>
          </div>
          <div>
            <h3 className="font-semibold text-fg mb-1">Middle · 50% / 25% watched</h3>
            <p>Among plays reaching the first quarter, how many reach halfway? Use it to choose a pacing, proof or demonstration test.</p>
          </div>
          <div>
            <h3 className="font-semibold text-fg mb-1">Offer · clicks and purchases</h3>
            <p>Check link CTR, purchase cost and ROAS alongside retention. More watch time alone does not establish a better sales ad.</p>
          </div>
        </div>
        <p className="text-[11px] text-fg-3 mt-3">
          These are test hypotheses, not causes proved by the data. Keep audiences and placement mix comparable. Fewer than 10 purchases is flagged as limited evidence, not a statistical significance
          test.
        </p>
      </Card>
      <div>
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-semibold text-[15px]">Ad performance</h2>
          <span className="text-[12px] text-fg-3">Choose up to 3 · sort to compare</span>
        </div>
        <DataTable
          dense
          stickyFirst
          searchLabel="Search ads"
          defaultSort={{ col: 1, dir: "desc" }}
          columns={columns}
          rows={filtered.map((ad) => ({
            id: ad.adId,
            search: `${ad.name} ${ad.adsetName}`,
            className: selected.includes(ad.adId) ? "!bg-accent-soft" : "",
            cells: [
              {
                node: (
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Compare ${ad.name}`}
                      checked={selected.includes(ad.adId)}
                      disabled={!ad.hasData || (!selected.includes(ad.adId) && compared.length >= 3)}
                      onChange={() => toggle(ad.adId)}
                      className="accent-accent h-4 w-4 shrink-0"
                    />
                    <NameCell name={ad.name} id={ad.adId} sub={ad.adsetName} thumb={ad.thumbnailUrl} state={!ad.hasData ? "No data returned" : ad.status.toLowerCase().replaceAll("_", " ")} />
                  </div>
                ),
                value: ad.name,
              },
              { node: cash(ad.spend, ad.currency), value: ad.spend },
              { node: count(ad.purchases), value: ad.purchases },
              { node: cash(retentionSignals(ad).cpa, ad.currency), value: retentionSignals(ad).cpa },
              { node: ad.roas == null ? "–" : `${ad.roas.toFixed(2)}×`, value: ad.roas },
              { node: <Pair top={count(ad.videoPlays)} sub={ad.avgWatchSeconds == null ? null : `${ad.avgWatchSeconds}s avg`} />, value: ad.videoPlays },
              { node: percent(ratio(ad.threeSecondViews, ad.videoPlays)), value: ratio(ad.threeSecondViews, ad.videoPlays) },
              { node: percent(retentionSignals(ad).middleHoldRate), value: retentionSignals(ad).middleHoldRate },
              { node: <Pair top={percent(retentionSignals(ad).linkCtr)} sub={`${count(ad.linkClicks)} clicks`} />, value: retentionSignals(ad).linkCtr },
              { node: percent(retentionSignals(ad).purchasePerClick), value: retentionSignals(ad).purchasePerClick },
            ],
          }))}
        />
        <p className="text-[11px] text-fg-3 -mt-3">* Purchases / clicks is a directional ratio. Attributed purchases can include views and engagement; it is not a click-only conversion rate.</p>
      </div>
    </div>
  );
}
