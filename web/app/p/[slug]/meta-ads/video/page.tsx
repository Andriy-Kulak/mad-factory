import { notFound } from "next/navigation";
import { getProductBySlug } from "@/lib/queries";
import { getMetaAdsRetention } from "@/lib/meta-ads-retention-load";
import { MetaAdsRetention } from "@/components/meta-ads-retention";
import { MetaTabs, parseRange } from "@/components/meta-ads";
import { Shell } from "@/components/shell";

export const dynamic = "force-dynamic";

export default async function VideoPerformancePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ range?: string; adset?: string; compare?: string }> }) {
  const [{ slug }, initial] = await Promise.all([params, searchParams]);
  const product = await getProductBySlug(slug);
  if (!product) notFound();
  const data = await getMetaAdsRetention(product.id);
  return (
    <Shell title="Meta ads" subtitle="Video performance · compare attention and purchase results over the same dates" tabs={<MetaTabs slug={slug} active="video" range={parseRange({})} />}>
      <MetaAdsRetention data={data} initial={initial} />
    </Shell>
  );
}
