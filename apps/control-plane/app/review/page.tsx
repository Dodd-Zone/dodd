import { getReviewIndex } from "@/lib/data/review";
import { FILTER_ORDER, type ReviewFilter } from "@/lib/review-index";
import { ReviewScreen } from "./ReviewScreen";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function ReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const tab = one(params.tab) === "history" ? "history" : "needs";
  const rawKind = one(params.kind);
  const kind = FILTER_ORDER.includes(rawKind as ReviewFilter) ? (rawKind as ReviewFilter) : null;
  const index = await getReviewIndex();
  return <ReviewScreen tab={tab} index={index} kind={kind} item={one(params.item) ?? null} />;
}

export const metadata = pageMeta("/review");
