// Review (/review): what agents wait for the owner to approve or answer, and with ?tab=history what was decided. What else the address holds
// (?q=, ?kind=, ?project=, the open ?item= with its ?pane= and ?file=) is the list's.
import { ReviewHistory } from "@/components/review/ReviewHistory";
import { ReviewQueue } from "@/components/review/ReviewQueue";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { pageMeta } from "@/lib/page-titles";
import { loadReviewPage } from "@/lib/pages/review";
import { loadHistoryPage } from "@/lib/pages/review-history";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/review");

export default async function ReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { tab } = await searchParams;
  return (
    <>
      <RecordTitle />
      <PageHeading title="Review" />
      {tab === "history" ? <ReviewHistory view={loadHistoryPage()} /> : <ReviewQueue view={loadReviewPage()} />}
    </>
  );
}
