"use client";

import Link from "next/link";
import { Button, TaskRow } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { choose, order, pick, search } from "@/lib/pages/list-spec";
import type { Loading } from "@/components/page/use-page-view";
import type { ExampleTask } from "./example-data";

const STATUS = { open: "Open", todo: "To do", doing: "Doing", waiting: "Waiting", done: "Done" };
const fields = (view?: { rows: ExampleTask[] }) => ({
  q: search<ExampleTask>("Search tasks", (t) => [t.id, t.title, t.project]),
  project: choose<ExampleTask>("Project", [...new Set(view?.rows.map((t) => t.project))].sort(), (t) => t.project, "No project"),
  owner: pick<ExampleTask>("Owner", { me: "Me", agent: "Agent" }, (t) => t.owner),
  status: pick<ExampleTask>("Status", STATUS, (t) => (t.status === "done" ? "done" : ["open", t.status]), "open"),
  sort: order<ExampleTask>({
    due: ["Due date", (a, b) => (a.due ?? "9").localeCompare(b.due ?? "9") || a.id.localeCompare(b.id)],
    title: ["Title", (a, b) => a.title.localeCompare(b.title)],
  }, "due"),
});

export function ExampleList({ view, state }: { view?: Loading<{ rows: ExampleTask[] }>; state?: string }) {
  return (
    <ListPage
      view={view}
      noun={["task", "tasks"]}
      layout="task"
      fields={fields}
      fixed={state === "fixed" ? { project: "ATLAS" } : undefined}
      groups={state === "grouped" ? { of: (t) => t.project, head: (id, rows) => ({ label: id === "none" ? "No project" : id, mono: id !== "none", defaultOpen: true, level: 2, progress: { total: rows.length, done: rows.filter((t) => t.status === "done").length } }) } : undefined}
      events="/api/roadmaps/events"
      toolbar={{ action: <Button variant="primary" icon="plus">Create task</Button> }}
      row={(t, clock) => (
        <TaskRow
          key={t.id} as={Link} {...clock} href={`/page-kit/${t.id}`} recordKey={t.id} title={t.title} owner={t.owner}
          due={t.status === "done" ? null : t.due} priority={t.priority} status={STATUS[t.status]}
        />
      )}
    />
  );
}
