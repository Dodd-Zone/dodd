"use client";

// The Inbox list (frame 0041, phone 0042): which notes wait for you, and what became of the others. A row opens the note beside the list.
// Pinned by scripts/inbox.selftest.ts and e2e/specs/32-inbox-list.spec.mjs.

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Row, Tag, Time, type StatusName } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import { refreshWhenBack } from "@/components/page/use-refresh";
import type { Loading } from "@/components/page/use-page-view";
import { agoValue, sourceLabel, type NoteStatus } from "@/lib/inbox-notes";
import { recordHref, useHeldRecord } from "@/components/library/use-held-record";
import type { InboxPage, ListedNote } from "@/lib/pages/inbox";
import type { PageError } from "@/lib/pages/page-view";
import { pick, search, type ListFields } from "@/lib/pages/list-spec";
import { NotePanel, type TypedNote } from "./NotePanel";

const STATUS: Record<NoteStatus, { kind: StatusName; label: string }> = {
  waiting: { kind: "todo", label: "Waiting" },
  processed: { kind: "done", label: "Processed" },
  archived: { kind: "skipped", label: "Archived" },
};
const FIELDS: ListFields<ListedNote> = {
  q: search("Search notes", (n) => [n.title, n.text]),
  status: pick("Status", { waiting: "Waiting", processed: "Processed", archived: "Archived" }, (n) => n.status, "waiting"),
};

/** A note that is not among the rows is not gone where its own file, or a folder of notes, can't be read. */
const unreadable = (partial: PageError[], id: string) => partial.some((p) => (p.item ? p.name === id.split("/").at(-1) : p.name !== "Tasks"));

export function InboxList({ view }: { view?: Loading<InboxPage> }) {
  const router = useRouter();
  const { id, open, close, link } = useOpenRecord("note");
  // A note that is being edited stays until its text is saved or discarded; a preview of Process is kept below, and asks nothing.
  const held = useHeldRecord("note", id);
  const [typed, setTyped] = useState<Record<string, TypedNote | null>>({});
  return (
    <ListPage<InboxPage>
      view={view}
      noun={["note", "notes"]}
      none="Inbox is empty"
      fields={FIELDS}
      layout={{ cells: [{ width: 88, end: true }, 80] }}
      events="/api/inbox/events"
      record={{ id, of: (n) => n.id, open }}
      row={(n, clock) => {
        const source = sourceLabel(n.source);
        return (
          <Row
            key={n.id} {...link(n.id)} title={n.title}
            meta={[<Time key="when" value={agoValue(n.when)} {...clock} format="ago" exact="row" />, source ? <Tag key="source" label={source} kind="source" /> : null]}
            // A note that waits says so by standing here; beside it, only what has a result has a status.
            status={n.status === "waiting" ? undefined : STATUS[n.status]}
          />
        );
      }}
      panel={held ? ({ rows, partial, asOf }) => (
        <NotePanel
          key={held} id={held} asOf={asOf}
          // A link to where a processed or archived note is now finds it too.
          note={rows.find((n) => n.id === held) ?? rows.find((n) => n.file === held)}
          unreadable={unreadable(partial, held)}
          typed={typed[held] ?? undefined} onTyped={(t) => setTyped((all) => ({ ...all, [held]: t }))}
          onClose={close} onMoved={(to) => window.history.replaceState(null, "", recordHref("note", to))} onChanged={() => void refreshWhenBack(router)}
        />
      ) : undefined}
    />
  );
}
