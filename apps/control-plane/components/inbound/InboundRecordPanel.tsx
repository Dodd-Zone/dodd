"use client";

// The open record beside the Inbound list (frame 0045): what its source says, the way to the source, and Archive in Dodd, which hides it
// here until it shows new activity and changes nothing at the source. Keys, outside a text field: e archives or restores, o opens it at
// the source. Opening a record writes nothing.

import Link from "next/link";
import { useContext, useEffect, useRef } from "react";
import { Button, InlineAlert, PanelSection, TextLink, type StatusName } from "@dodd/ui";
import { RecordFooter } from "@/components/page/DraftBar";
import { ListContext, reasonOf, useChange } from "@/components/page/record-context";
import type { RecordKind } from "@/components/page/RecordPanel";
import { toast } from "@/components/shell/ToastHost";
import type { InboundRecord, ListedRecord } from "@/lib/pages/inbound";
import { pageKeyAllowed } from "@/lib/shortcuts";
import { ProviderDetail } from "./ProviderParts";

/** The mark of a record: what it asks for comes first. */
export const markOf = ({ state, decision }: Pick<ListedRecord, "state" | "decision">): { kind: StatusName; label: string } => {
  if (state === "archived") return { kind: "skipped", label: "Archived" };
  if (decision) return { kind: "waiting", label: "Owner decision" };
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

function Actions({ record }: { record: InboundRecord }) {
  const { change, busy, error } = useChange();
  const { changed } = useContext(ListContext);
  const archived = record.state === "archived";
  const going = useRef(false);
  const toggle = async () => {
    // One press at a time, also of the key: a second one would archive what is archived already.
    if (going.current) return;
    going.current = true;
    let previous: Entry = null;
    const done = await change(async () => { previous = await send(record, !archived); }, `“${record.title}” was not ${archived ? "restored" : "archived"}`);
    going.current = false;
    if (!done || archived) return;
    toast(`Archived in Dodd, the source is unchanged: ${record.title}${record.decision ? " (it left Review, too)" : ""}`, {
      action: {
        label: "Undo",
        onSelect: () => void send(record, false, previous).then(() => changed?.(), (err: unknown) => toast(`“${record.title}” is still archived: ${reasonOf(err)}`, { tone: "error" })),
      },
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
        {error ? <InlineAlert tone="error" text={`Not ${archived ? "restored" : "archived"}: ${error}`} /> : null}
        {record.archivable ? <Button variant="primary" busy={busy} onClick={() => void toggle()}>{archived ? "Restore" : "Archive in Dodd"}</Button> : null}
        <p className="dodd-none">
          {!record.archivable ? "This record has no usable key, so it can't be archived."
            : archived ? `Restoring puts it back in the list${review}.`
              : `Hides it here${review} until it shows new activity. Nothing changes at the source.`}
        </p>
      </div>
    </RecordFooter>
  );
}

function Sections({ record, level }: { record: InboundRecord; level: 2 | 3 }) {
  const { detail } = record;
  const said = detail.meta || detail.facts?.length || detail.blocks?.length || detail.commands?.length || detail.note;
  return (
    <>
      {record.decision ? (
        <PanelSection title="Decision" level={level}>
          <p>The source asked for your decision. This is the same record as the item in Review: archiving it here does not decide it.</p>
          <TextLink as={Link} href="/review" label="Open in Review" />
        </PanelSection>
      ) : null}
      {record.state === "returned" ? (
        <PanelSection title="Returned" level={level}>
          <p>You archived it earlier. The source shows new activity, so it is back.</p>
        </PanelSection>
      ) : null}
      <PanelSection title="Details" level={level}>
        {detail.meta ? <p>{detail.meta}</p> : null}
        {said ? <ProviderDetail detail={detail} /> : <p className="dodd-none">{record.sourceLabel} says nothing more about it.</p>}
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
