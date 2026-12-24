// One task as a page of its own (/tasks/T-0042): the panel of the Tasks list with the whole page for itself.

import { TaskPage } from "@/components/tasks/task/TaskPanel";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { pageMeta } from "@/lib/page-titles";
import { loadTask } from "@/lib/pages/task";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  return pageMeta(`/tasks/${(await params).id}`);
}

export default async function Page({ params }: Props) {
  const id = idOf((await params).id);
  return (
    <>
      <RecordTitle />
      <TaskPage id={id} view={loadTask(id)} />
    </>
  );
}
