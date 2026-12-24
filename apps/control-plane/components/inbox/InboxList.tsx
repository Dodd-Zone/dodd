"use client";

// The Inbox list (frame 0041, phone 0042): which notes wait for you, and what became of the others. A row opens the note beside the list.
// Pinned by scripts/inbox.selftest.ts and e2e/specs/32-inbox-list.spec.mjs.

import { useSearchParams } from "next/navigation";
import { Row, Tag, Time } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import { useRecordPanel } from "@/components/page/RecordPanel";
import type { Loading } from "@/components/page/use-page-view";
import { agoValue, sourceLabel } from "@/lib/inbox-notes";
import type { InboxPage, ListedNote } from "@/lib/pages/inbox";
import { pick, search, type ListFields } from "@/lib/pages/list-spec";
import { NOTE, STATUS } from "./NotePanel";

const FIELDS: ListFields<ListedNote> = {
  q: search("Search notes", (n) => [n.title, n.text]),
  status: pick("Status", { waiting: "Waiting", processed: "Processed", archived: "Archived" }, (n) => n.status, "waiting"),
};

export function InboxList({ view }: { view?: Loading<InboxPage> }) {
  const { record, link, panel } = useRecordPanel(NOTE);
  // Among notes that only wait, a word on every row would say nothing.
  const mixed = (useSearchParams().get("status") ?? "waiting") !== "waiting";
  return (
    <ListPage<InboxPage>
      view={view}
      noun={["note", "notes"]}
      none="Inbox is empty"
      fields={FIELDS}
      layout={{ cells: [{ width: 88, end: true }, 80] }}
      events="/api/inbox/events"
      record={record}
      row={(n, clock) => {
        const source = sourceLabel(n.source);
        return (
          <Row
            key={n.id} {...link(n.id)} title={n.title}
            meta={[<Time key="when" value={agoValue(n.when)} {...clock} format="ago" exact="row" />, source ? <Tag key="source" label={source} kind="source" /> : null]}
            status={mixed || n.status !== "waiting" ? STATUS[n.status] : undefined}
          />
        );
      }}
      panel={panel}
    />
  );
}
