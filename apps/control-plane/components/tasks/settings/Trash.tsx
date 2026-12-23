"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, EmptyState, FormSection, Row, RowList, Time } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { inboxHref } from "@/lib/inbox-notes";
import type { TrashedRecord } from "@/lib/pages/task-settings-view";
import { ApiError, restoreFromTrash } from "@/lib/tasks-client";
import { whyNotRestored } from "./draft";

/** The deleted tasks and notes. A Restore is done at once and is no part of the Save bar: what is typed above stays. */
export function Trash({ trash, asOf }: { trash: TrashedRecord[] | null; asOf: string }) {
  return (
    <FormSection title="Trash" note="Deleted tasks and notes. A restored task has its key and its comments again.">
      {trash === null ? <p data-part="wrong">The trash can&apos;t be read, so it is not known what is in it</p>
        : trash.length ? <RowList label="Trash">{trash.map((record) => <Deleted key={`${record.kind} ${record.id}`} record={record} asOf={asOf} />)}</RowList>
          : <EmptyState text="Nothing in the trash" />}
    </FormSection>
  );
}

function Deleted({ record: { kind, id, recordKey, title, deleted }, asOf }: { record: TrashedRecord; asOf: string }) {
  const router = useRouter();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [state, setState] = useState<"busy" | "done" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const restore = async (row: Element | null) => {
    /** The row goes, and the focus with it: on to the next Restore. */
    const leaveRow = () => {
      if (!row?.contains(document.activeElement)) return;
      const next = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector<HTMLElement>("button[aria-label^='Restore ']") ?? document.getElementById("trash");
      next?.focus({ preventScroll: true });
    };
    setState("busy");
    setFailed(null);
    try {
      const { restored } = await restoreFromTrash(kind, id);
      const href = kind === "task" ? `/tasks?task=${encodeURIComponent(restored)}` : inboxHref(restored);
      toast(`Restored ${recordKey ?? `“${title}”`}`, { action: { label: "Open", onSelect: () => leave(() => router.push(href), new URL(href, window.location.href)) } });
      leaveRow();
      setState("done");
    } catch (e) {
      // It is gone: its row goes, too, when the page is read again, and a message in it would go with it.
      if (e instanceof ApiError && e.status === 404) {
        toast(`${recordKey ?? `“${title}”`}: ${whyNotRestored(e)}`, { tone: "error" });
        leaveRow();
      } else setFailed(whyNotRestored(e));
      setState(null);
    }
    void refreshWhenBack(router);
  };
  // Until the page has been read again.
  if (state === "done") return null;
  return (
    <Row
      lead={kind} recordKey={recordKey} title={title} note={failed ? <span data-part="wrong" role="alert">{failed}</span> : undefined}
      meta={[<span key="when">deleted <Time value={deleted} now={Math.max(Date.parse(asOf), Date.parse(deleted))} timeZone={timeZone} format="ago" /></span>]}
      actions={<Button busy={state === "busy"} busyLabel="Restoring…" onClick={(e) => void restore(e.currentTarget.closest("li"))} aria-label={`Restore ${recordKey ?? title}`}>Restore</Button>}
    />
  );
}
