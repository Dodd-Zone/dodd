"use client";

// The Inbox list (frame 0041, phone 0042): which notes wait for you, and what became of the others. A row opens the note beside the list.
// Pinned by scripts/inbox.selftest.ts and e2e/specs/32-inbox-list.spec.mjs.

import { Row, Tag, Time, type StatusName } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useOpenRecord } from "@/components/page/use-open-record";
import { useRefresh } from "@/components/page/use-refresh";
import type { Loading } from "@/components/page/use-page-view";
import { agoValue, sourceLabel, type NoteStatus } from "@/lib/inbox-notes";
import type { InboxPage, ListedNote } from "@/lib/pages/inbox";
import { pick, search, type ListFields } from "@/lib/pages/list-spec";
import { NotePanel } from "./NotePanel";

const STATUS: Record<NoteStatus, { kind: StatusName; label: string }> = {
  waiting: { kind: "todo", label: "Waiting" },
  processed: { kind: "done", label: "Processed" },
  archived: { kind: "skipped", label: "Archived" },
};
const FIELDS: ListFields<ListedNote> = {
  q: search("Search notes", (n) => [n.title, n.text]),
  status: pick("Status", { waiting: "Waiting", processed: "Processed", archived: "Archived" }, (n) => n.status, "waiting"),
};

export function InboxList({ view }: { view?: Loading<InboxPage> }) {
  const [, refresh] = useRefresh();
  const { id, open, close, link } = useOpenRecord("note");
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
            meta={[<Time key="when" value={agoValue(n.when)} {...clock} format="ago" exact={false} />, source ? <Tag key="source" label={source} kind="source" /> : null]}
            // A note that waits says so by standing here; beside it, only what has a result has a status.
            status={n.status === "waiting" ? undefined : STATUS[n.status]}
          />
        );
      }}
      panel={id ? ({ rows }) => (
        // A link to where a processed or archived note is now finds it too.
        <NotePanel key={id} id={id} note={rows.find((n) => n.id === id) ?? rows.find((n) => n.file === id)} onClose={close} onChanged={refresh} />
      ) : undefined}
    />
  );
}
