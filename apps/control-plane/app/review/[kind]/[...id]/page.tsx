// One item of Review at an address of its own: /review/<kind>/<id>, with the filter of the queue it was opened from. An id can hold "/", which a link writes
// as %2F; written as it is, it is found, too. An id in the form of 0.65.0 opens the same item.
import { notFound } from "next/navigation";
import { ReviewItemPage } from "@/components/review/ReviewItemPage";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { pageMeta } from "@/lib/page-titles";
import { loadOpenedItem } from "@/lib/pages/review";
import { idOf } from "@/lib/pages/words";
import { currentReviewId, parseReviewId } from "@/lib/review-queue";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ kind: string; id: string[] }> };

export async function generateMetadata({ params }: Props) {
  const { kind, id } = await params;
  return pageMeta(`/review/${kind}/${id.join("/")}`);
}

export default async function ReviewItemRoute({ params }: Props) {
  const { kind, id: parts } = await params, id = currentReviewId(`${kind}:${parts.map(idOf).join("/")}`);
  if (!parseReviewId(id)) notFound();
  return (
    <>
      <RecordTitle />
      <ReviewItemPage key={id} id={id} view={loadOpenedItem(id)} />
    </>
  );
}
