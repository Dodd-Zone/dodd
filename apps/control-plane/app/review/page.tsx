// Review (/review): what agents wait for the owner to approve or answer, and with ?tab=history what was decided. What else the address holds
// (?q=, ?kind=, ?project=, the open ?item= with its ?pane= and ?file=) is the list's. An item named as before this page goes on to its new name.
import { redirect } from "next/navigation";
import { ReviewHistory } from "@/components/review/ReviewHistory";
import { ReviewQueue } from "@/components/review/ReviewQueue";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { pageMeta } from "@/lib/page-titles";
import { loadReviewPage } from "@/lib/pages/review";
import { loadHistoryPage, receiptHref, sharedHref } from "@/lib/pages/review-history";
import { renamedItem } from "@/lib/pages/review-links";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/review");

export default async function ReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams(Object.entries(await searchParams).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v])));
  const moved = receiptHref(query) ?? sharedHref(query) ?? renamedItem(query);
  if (moved) redirect(moved);
  return (
    <>
      <RecordTitle />
      <PageHeading title="Review" />
      {query.get("tab") === "history" ? <ReviewHistory view={loadHistoryPage()} /> : <ReviewQueue view={loadReviewPage()} />}
    </>
  );
}
