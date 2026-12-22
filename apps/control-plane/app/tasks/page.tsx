// Tasks (/tasks): the owner's and the agents' tasks, one markdown file each under content/tasks/. The filters are in the
// address (lib/pages/task-fields.ts); an address from before this page goes on to its new one (lib/old-addresses.ts).

import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { TasksList } from "@/components/tasks/TasksList";
import { PageHeading } from "@/components/ui/PageFrame";
import { tasksRedirect } from "@/lib/old-addresses";
import { loadTasksPage } from "@/lib/pages/tasks";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

type Query = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/tasks", await searchParams);
}

/** What is due, each a link to exactly those tasks: a due date has no filter of its own in the toolbar. */
async function Due() {
  const { counts, error } = await loadTasksPage();
  const said = error ? [] : ([["overdue", "overdue"], ["today", "due today"], ["week", "due this week"]] as const).filter(([due]) => counts[due]);
  return said.map(([due, words], i) => (
    <span key={due} data-part={due === "week" && i ? "wide" : undefined}>{i ? " · " : ""}<Link href={`/tasks?due=${due}`}>{counts[due]} {words}</Link></span>
  ));
}

export default async function TasksPage({ searchParams }: { searchParams: Query }) {
  const query = Object.entries(await searchParams).flatMap(([name, value]) => [value ?? []].flat().map((v) => [name, v]));
  const now = tasksRedirect(new URLSearchParams(query));
  if (now) redirect(now);
  return (
    <>
      <RecordTitle />
      <PageHeading title="Tasks" sub={<Suspense fallback={"\u00a0"}><Due /></Suspense>} />
      <TasksList view={loadTasksPage()} />
    </>
  );
}
