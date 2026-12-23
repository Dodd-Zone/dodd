// Review (/review): what agents wait for the owner to approve or answer. What the address holds (?q=, ?kind=, ?project=, the open ?item= with
// its ?pane= and ?file=) is the list's. ?tab=history is still the list of before (ReviewScreen.tsx).
import { ReviewQueue } from "@/components/review/ReviewQueue";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { getReviewIndex } from "@/lib/data/review";
import { workspaceTimeZone } from "@/lib/data/tasks";
import { pageMeta } from "@/lib/page-titles";
import { loadReviewPage } from "@/lib/pages/review";
import { FILTER_ORDER, type ReviewFilter } from "@/lib/review-index";
import { ReviewScreen } from "./ReviewScreen";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/review");

export default async function ReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  if (one(params.tab) === "history") {
    const kind = FILTER_ORDER.find((k): k is ReviewFilter => k === one(params.kind)) ?? null;
    return <ReviewScreen index={await getReviewIndex()} kind={kind} item={one(params.item) ?? null} timeZone={workspaceTimeZone()} />;
  }
  return (
    <>
      <RecordTitle />
      <PageHeading title="Review" />
      <ReviewQueue view={loadReviewPage()} />
    </>
  );
}
