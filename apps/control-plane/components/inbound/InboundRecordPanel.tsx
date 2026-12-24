"use client";

// The open record beside the Inbound list (frame 0045): what its source says, the way to the source, "Make a task", which copies it into
// one task and shows that task from then on, and Archive in Dodd, which hides it here until it shows new activity. Neither changes
// anything at the source. A record that asks for a decision leads to its item in Review. Keys, outside a text field: e archives or
// restores, o opens it at the source. Opening a record writes nothing.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useRef } from "react";
import { Button, InlineAlert, PanelSection, TextLink, Time, type StatusName } from "@dodd/ui";
import { notKnown } from "@/components/page/away";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListContext, reasonOf, useChange } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { InboundRecord, ListedRecord } from "@/lib/pages/inbound";
import { historyHref } from "@/lib/pages/review-links";
import { pageKeyAllowed } from "@/lib/shortcuts";
import { Cell, ProviderDetail } from "./ProviderParts";

/** The mark of a record: what it asks for comes first, in the words of its item in Review. */
export const markOf = ({ state, decision }: Pick<ListedRecord, "state" | "decision">): { kind: StatusName; label: string } => {
  if (state === "archived") return { kind: "skipped", label: "Archived" };
  if (decision) return { kind: "waiting", label: decision };
  return state === "returned" ? { kind: "waiting", label: "Returned" } : { kind: "todo", label: "Open" };
};

/** The archive entry that an archive replaced (lib/data/inbound-archive.ts), kept for Undo. */
type Entry = { archivedAt: string; activityAt: string | null } | null;

async function send(record: InboundRecord, archived: boolean, previous: Entry = null): Promise<Entry> {
  const res = await fetch("/api/inbound/archive", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source: record.source, key: record.key, archived, activityAt: record.activityAt, ...(previous ? { previous } : {}) }),
  });
  const answer = (await res.json().catch(() => ({}))) as { error?: string; previous?: Entry };
  if (!res.ok) throw new Error(answer.error || `The dashboard answered with an error (${res.status})`);
  return answer.previous ?? null;
}

/** A task from the record. The route reads the record from its source again: this only names it. Each refusal is a sentence of its own.
 *  Without an answer the task may be there, so that one doesn't say that none was made. */
async function makeTask(record: InboundRecord): Promise<{ task: { id: string; key: string | null; href: string }; created: boolean }> {
  const res = await fetch("/api/inbound/promote", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: record.id }) }).catch(() => {
    throw new Error(notKnown("It isn't known whether the task was made.", "Then open the record again."));
  });
  const answer = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; task?: { id: string; key: string | null; href: string }; created?: boolean };
  if (res.ok && answer.task) return { task: answer.task, created: Boolean(answer.created) };
  const why = res.status === 404 ? `${record.sourceLabel} no longer sends this record, so there is nothing to copy.`
    : answer.reason === "busy" ? "something else is writing tasks. Try again in a moment."
      : answer.error || `The dashboard answered with an error (${res.status})`;
  throw new Error(`No task was made: ${why}`);
}

/** Makes the record's task. One press at a time; a second press, or a second tab, gets the same task from the route. */
function useMakeTask(record: InboundRecord) {
  const { change, busy, error } = useChange();
  const router = useRouter();
  const going = useRef(false);
  const make = async () => {
    if (going.current) return;
    going.current = true;
    let made: Awaited<ReturnType<typeof makeTask>> | null = null;
    await change(async () => { made = await makeTask(record); }, `“${record.title}”`);
    going.current = false;
    if (!made) return;
    const { task, created } = made as Awaited<ReturnType<typeof makeTask>>;
    const name = task.key ?? task.id;
    toast(created ? `Task ${name} made from: ${record.title}` : `This record has the task ${name} already`, { action: { label: "Open", onSelect: () => router.push(task.href) } });
  };
  return { make, busy, error };
}

function Actions({ record }: { record: InboundRecord }) {
  const { change, busy, error } = useChange();
  const task = useMakeTask(record);
  const { changed } = useContext(ListContext);
  const archived = record.state === "archived";
  // The route names a record by the key its source gave, as the archive does.
  const free = !record.task && record.archivable;
  const going = useRef(false);
  const toggle = async () => {
    // One press at a time, also of the key: a second one would archive what is archived already.
    if (going.current) return;
    going.current = true;
    let previous: Entry = null;
    const done = await change(async () => { previous = await send(record, !archived); }, `“${record.title}” was not ${archived ? "restored" : "archived"}`);
    going.current = false;
    if (!done || archived) return;
    const undo = (): void => void send(record, false, previous).then(() => changed?.(), (err: unknown) => toast(`“${record.title}” is still archived: ${reasonOf(err)}`, { tone: "error", action: { label: "Retry", onSelect: undo } }));
    toast(`Archived in Dodd, the source is unchanged: ${record.title}${record.decision ? " (it left Review, too)" : ""}`, {
      action: { label: "Undo", onSelect: undo },
    });
  };
  const act = useRef(toggle);
  useEffect(() => { act.current = toggle; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!pageKeyAllowed(e) || e.repeat) return;
      if (e.key === "e" && record.archivable) {
        e.preventDefault();
        void act.current();
      } else if (e.key === "o" && record.url) {
        e.preventDefault();
        window.open(record.url, "_blank", "noopener,noreferrer");
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [record]);
  const review = record.decision ? " and in Review" : "";
  return (
    <RecordFooter>
      <div className="inbound-foot">
        {task.error && !record.task ? <InlineAlert tone="error" text={task.error} /> : null}
        {error ? <InlineAlert tone="error" text={`Not ${archived ? "restored" : "archived"}: ${error}`} /> : null}
        {free && record.tasksUnread ? <InlineAlert tone="warning" text="This record may have a task already: not all tasks can be read. Repair what Details names before you make another one." sources={[{ name: "Tasks", reason: record.tasksUnread }]} /> : null}
        {free ? <Button variant="primary" busy={task.busy} busyLabel="Making the task…" onClick={() => void task.make()}>Make a task</Button> : null}
        {record.archivable ? <Button variant={free ? "secondary" : "primary"} busy={busy} onClick={() => void toggle()}>{archived ? "Restore" : "Archive in Dodd"}</Button> : null}
        <p className="dodd-none">
          {!record.archivable ? "This record has no usable key, so it can't be archived or made a task."
            : `${free ? `A task gets a copy of its text${record.url ? " and a link back" : ""}. ` : ""}${archived
              ? `Restoring puts it back in the list${review}.`
              : `Archiving hides it here${review} until it shows new activity. Nothing changes at the source.`}`}
        </p>
      </div>
    </RecordFooter>
  );
}

/** A day, or a time with its offset: what Time can read. Another text of an age cell stands as the source wrote it. */
const INSTANT = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)? ?(Z|[+-]\d{2}:?\d{2}))?$/;

/** What the source says, as one card: its facts two to a line, then its words. A time is said as its row says it. */
function Said({ detail }: { detail: InboundRecord["detail"] }) {
  const { asOf } = useContext(ListContext);
  const clock = { now: asOf ?? new Date().toISOString(), timeZone: useWorkspaceZone() ?? "UTC" };
  const { facts, ...rest } = detail;
  const words = rest.blocks?.length || rest.commands?.length || rest.note;
  // A record with only its line under the title has no card.
  if (!facts?.length && !words) return null;
  return (
    <div className="dodd-inbound-card">
      {facts?.length ? (
        <dl className="dodd-inbound-facts">
          {facts.map((fact, i) => (
            <div key={i}>
              <dt>{fact.label}</dt>
              <dd>{fact.cells.map((cell, j) => (cell.kind !== "age" ? <Cell key={j} cell={cell} />
                : INSTANT.test(cell.text) ? <Time key={j} value={cell.text} {...clock} format="relative" /> : <span key={j}>{cell.text}</span>))}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {words ? <div className="dodd-inbound-words"><ProviderDetail detail={rest} /></div> : null}
    </div>
  );
}

function Sections({ record, level }: { record: InboundRecord; level: 2 | 3 }) {
  const { detail } = record;
  // Its item in Review; once it is archived, Review's history has it.
  const item = `inbound:${record.source}/${record.key}`;
  const review = record.state === "archived" ? historyHref(item) : `/review?${new URLSearchParams({ item })}`;
  const said = detail.meta || detail.facts?.length || detail.blocks?.length || detail.commands?.length || detail.note;
  return (
    <>
      {record.decision ? (
        <PanelSection title="Decision" level={level}>
          <p>The source asked for your decision. {record.state === "archived"
            ? "You archived the record, so Review lists it in its history."
            : "This is the same record as the item in Review: archiving it here does not decide it."}</p>
          <TextLink as={Link} href={review} label="Open in Review" />
        </PanelSection>
      ) : null}
      {record.state === "returned" ? (
        <PanelSection title="Returned" level={level}>
          <p>You archived it earlier. The source shows new activity, so it is back.</p>
        </PanelSection>
      ) : null}
      {record.task ? (
        <PanelSection title="Task" level={level}>
          <p>{record.task.title} · {record.task.status}</p>
          <TextLink as={Link} href={record.task.href} label={`Open ${record.task.key ?? record.task.id}`} />
        </PanelSection>
      ) : null}
      <PanelSection title="Details" level={level}>
        {detail.meta ? <p>{detail.meta}</p> : null}
        {said ? <Said detail={detail} /> : <p className="dodd-none">{record.sourceLabel} says nothing more about it.</p>}
        {record.url ? <TextLink kind="external" href={record.url} label={`Open at ${record.sourceLabel}`} /> : null}
      </PanelSection>
      <Actions record={record} />
    </>
  );
}

const headerOf = (r: ListedRecord) => ({ title: r.title, record: r.id, recordKey: r.sourceLabel, status: markOf(r) });

export const RECORD: RecordKind<InboundRecord, ListedRecord> = {
  noun: "record",
  param: "record",
  idIsNoName: true,
  words: { missing: "No source sends this record any more. It may have been closed or deleted there.", gone: "No source sends this record any more. What you see is from before." },
  from: "/api/inbound/record",
  all: { href: "/inbound", label: "All records" },
  of: (r) => r.id,
  known: headerOf,
  header: headerOf,
  sections: (record, at) => <Sections key={record.id} record={record} {...at} />,
};
