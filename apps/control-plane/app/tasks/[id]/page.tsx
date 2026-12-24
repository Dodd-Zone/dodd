// One task as a page of its own (/tasks/T-0042): the panel of the Tasks list with the whole page for itself.

import { TaskPage } from "@/components/tasks/task/TaskPanel";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { NOT_FOUND_TITLES, recordMeta } from "@/lib/page-titles";
import { loadTask } from "@/lib/pages/task";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  const id = idOf((await params).id);
  const { task, missing, trashed } = await loadTask(id);
  return missing && !trashed ? { title: NOT_FOUND_TITLES.task } : recordMeta("/tasks", id, task?.title);
}

export default async function Page({ params }: Props) {
  const id = idOf((await params).id);
  return (
    <>
      <RecordTitle own={id} />
      <TaskPage id={id} view={loadTask(id)} />
    </>
  );
}
