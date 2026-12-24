"use client";

import { Button, Field, InlineAlert, PanelSection, TaskRow, TextField } from "@dodd/ui";
import { DraftBar, SavedNow } from "@/components/page/DraftBar";
import { ListPage } from "@/components/page/ListPage";
import { useChange } from "@/components/page/record-context";
import { RecordPage } from "@/components/page/RecordPage";
import { useRecordPanel, type RecordKind } from "@/components/page/RecordPanel";
import { useDraft } from "@/components/page/use-draft";
import type { Loading } from "@/components/page/use-page-view";
import type { ExampleTask } from "@/app/page-kit/example-data";
import { NONE } from "@/lib/filter-params";
import { order, pick, search } from "@/lib/pages/list-spec";
import type { ExampleRecord } from "./example-record";

const STATUS = { todo: "To do", doing: "Doing", waiting: "Waiting", done: "Done" };

/** On a real page this is a function of lib/api-client.ts. `expected`: what stood there when somebody began to change it. */
async function send(change: { id: string; expected: Partial<ExampleRecord> } & Partial<ExampleRecord>) {
  const res = await fetch("/page-kit-record/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
  if (!res.ok) throw new Error((await res.json()).error);
}

const TASK: RecordKind<ExampleRecord, ExampleTask> = {
  noun: "task",
  param: "task",
  from: "/page-kit-record/read",
  all: { href: "/page-kit-record", label: "All tasks" },
  page: (id) => `/page-kit-record/${encodeURIComponent(id)}`,
  of: (row) => row.id,
  known: (row) => ({ title: row.title, recordKey: row.id, status: STATUS[row.status] }),
  header: (task) => ({ title: task.title, recordKey: task.id, status: STATUS[task.status], facts: [task.project === NONE ? null : task.project] }),
  rename: (task) => (task.owner === "me" ? (title, before) => send({ id: task.id, title, expected: { title: before } }) : undefined),
  sections: (task, at) => (
    <>
      <PanelSection title="Status" {...at}><Finish task={task} /></PanelSection>
      <PanelSection title="Details" {...at}><Details task={task} /></PanelSection>
      <PanelSection title="Steps" count={task.steps.length} {...at}><ol>{task.steps.map((step) => <li key={step}>{step}</li>)}</ol></PanelSection>
    </>
  ),
};

function Finish({ task }: { task: ExampleRecord }) {
  const { change, busy, error } = useChange();
  const done = task.status === "done";
  return (
    <>
      <div><Button busy={busy} onClick={() => void change(() => send({ id: task.id, status: done ? "todo" : "done", expected: { status: task.status } }))}>{done ? "Open again" : "Mark as done"}</Button></div>
      {error ? <InlineAlert tone="error" text={`Could not change the status: ${error}`} /> : null}
    </>
  );
}

function Details({ task }: { task: ExampleRecord }) {
  const { values, set, theirs, bar } = useDraft({ note: task.note, place: task.place }, { note: "note", place: "place" }, (changed, expected) => send({ id: task.id, ...changed, expected }));
  return (
    <>
      <Field label="Note"><TextField value={values.note} onChange={(e) => set("note", e.target.value)} /></Field>
      <SavedNow show={theirs.includes("note")} label="The note as it is saved now" text={task.note} />
      <Field label="Place"><TextField value={values.place} onChange={(e) => set("place", e.target.value)} /></Field>
      <SavedNow show={theirs.includes("place")} label="The place as it is saved now" text={task.place} />
      <DraftBar bar={bar} />
    </>
  );
}

export function ExampleRecords({ view }: { view: Loading<{ rows: ExampleTask[] }> }) {
  const task = useRecordPanel(TASK);
  return (
    <ListPage
      view={view}
      noun={["task", "tasks"]}
      layout="task"
      fields={{
        q: search<ExampleTask>("Search tasks", (t) => [t.id, t.title]),
        status: pick<ExampleTask>("Status", { open: "Open", done: "Done" }, (t) => (t.status === "done" ? "done" : "open")),
        sort: order<ExampleTask>({ id: ["Number", (a, b) => a.id.localeCompare(b.id)] }, "id"),
      }}
      row={(t, clock) => (
        <TaskRow key={t.id} {...clock} {...task.link(t.id)} recordKey={t.id} title={t.title} owner={t.owner} due={t.status === "done" ? null : t.due} priority={t.priority} status={STATUS[t.status]} />
      )}
      record={task.record}
      panel={task.panel}
    />
  );
}

/** A record over a page that is no list. */
export function ExampleOver() {
  const task = useRecordPanel(TASK, { form: "sheet" });
  return (
    <div>
      <p>{["T-0002", "T-0003"].map((id) => <Button key={id} onClick={() => task.go(id)}>{`Open ${id}`}</Button>)}</p>
      {task.panel}
    </div>
  );
}

export function ExampleRecordPage({ id, view }: { id: string; view: Loading<ExampleRecord> }) {
  return <RecordPage kind={TASK} id={id} view={view} trail={(task) => [{ href: "/page-kit-record", label: "Records" }, ...(task && task.project !== NONE ? [{ href: `/page-kit-record?q=${task.project}`, label: task.project }] : [])]} />;
}
