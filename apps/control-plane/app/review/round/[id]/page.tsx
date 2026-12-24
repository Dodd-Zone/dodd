// One round of questions: /review/round/<id>, with the filter of the queue it was opened from. ?look: the look before sending. ?document=: the
// question whose document is open.
import { RoundPage } from "@/components/review/round/RoundPage";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { pageMeta } from "@/lib/page-titles";
import { loadRound } from "@/lib/pages/rounds";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  return pageMeta(`/review/round/${(await params).id}`);
}

export default async function RoundRoute({ params }: Props) {
  const id = `round:${idOf((await params).id)}`;
  return (
    <>
      <RecordTitle />
      <RoundPage key={id} id={id} view={loadRound(id)} />
    </>
  );
}
