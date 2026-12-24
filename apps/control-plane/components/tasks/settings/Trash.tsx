"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { Button, EmptyState, FormSection, Key, ShowMore, Time } from "@dodd/ui";
import { refreshWhenBack } from "@/components/page/use-refresh";
import { leave } from "@/components/shell/leave-guard";
import { toast } from "@/components/shell/ToastHost";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { inboxHref } from "@/lib/inbox-notes";
import type { TrashedRecord } from "@/lib/pages/task-settings-view";
import { ApiError, restoreFromTrash } from "@/lib/tasks-client";
import { whyNotRestored } from "./draft";

const MANY = 20;

/** The deleted tasks and notes. A Restore is done at once and is no part of the Save bar: what is typed above stays. */
export function Trash({ trash, asOf }: { trash: TrashedRecord[] | null; asOf: string }) {
  const [limit, setLimit] = useState(MANY);
  return (
    <FormSection title="Trash" note="Deleted tasks and notes. A restored task has its key and its comments again.">
      {trash === null ? <p data-part="wrong">The trash can&apos;t be read, so it is not known what is in it</p>
        : trash.length ? (
          <>
            <ul className="dodd-trash" aria-label="Trash">{trash.slice(0, limit).map((record) => <Deleted key={`${record.kind} ${record.id}`} record={record} asOf={asOf} />)}</ul>
            {trash.length > MANY ? <ShowMore state={limit < trash.length ? "idle" : "end"} count={Math.min(MANY, trash.length - limit)} onMore={() => setLimit(limit + MANY)} /> : null}
          </>
        ) : <EmptyState text="Nothing in the trash" />}
    </FormSection>
  );
}

/**
 * The row goes, and the focus with it: on to the nearest Restore that stays, first below, then above, else to the trash itself. Several can go in one moment,
 * and one that has its answer still stands there until the page is drawn: each says so as it goes. One that is on its way comes last, because it goes, too.
 */
function leaveRow(row: HTMLElement | null | undefined) {
  if (!row) return;
  row.dataset.going = "";
  if (!row.contains(document.activeElement)) return;
  const rows = [...(row.parentElement?.children ?? [])] as HTMLElement[];
  const at = rows.indexOf(row);
  const others = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].filter((other) => !("going" in other.dataset));
  const buttons = others.flatMap((other) => other.querySelector<HTMLElement>("[data-part=actions] button") ?? []);
  const next = buttons.find((button) => button.getAttribute("aria-busy") !== "true") ?? buttons[0] ?? document.getElementById("trash");
  next?.focus({ preventScroll: true });
}

function Deleted({ record: { kind, id, recordKey, title, deleted }, asOf }: { record: TrashedRecord; asOf: string }) {
  const router = useRouter();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [state, setState] = useState<"busy" | "done" | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  // The page can be read again, for another Restore, before the answer to this one is there: then the list takes the row away. Its layout effects end while it still stands there.
  useLayoutEffect(() => {
    const row = button.current?.closest("li");
    if (!row) return;
    delete row.dataset.going;
    return () => leaveRow(row);
  }, []);

  const restore = async () => {
    setState("busy");
    setFailed(null);
    try {
      const { restored } = await restoreFromTrash(kind, id);
      const href = kind === "task" ? `/tasks?task=${encodeURIComponent(restored)}` : inboxHref(restored);
      toast(`Restored ${recordKey ?? `“${title}”`}`, { action: { label: "Open", onSelect: () => leave(() => router.push(href), new URL(href, window.location.href)) } });
      leaveRow(button.current?.closest("li"));
      setState("done");
    } catch (e) {
      // It is gone: its row goes, too, when the page is read again, and a message in it would go with it.
      if (e instanceof ApiError && e.status === 404) {
        toast(`${recordKey ?? `“${title}”`}: ${whyNotRestored(e)}`, { tone: "error" });
        leaveRow(button.current?.closest("li"));
      } else setFailed(whyNotRestored(e));
      setState(null);
    }
    void refreshWhenBack(router);
  };
  // Until the page has been read again.
  if (state === "done") return null;
  return (
    <li>
      <span data-part="what">{kind}{recordKey ? <Key value={recordKey} /> : null}</span>
      <span data-part="title" dir="auto">{title}</span>
      <span data-part="when"><span>deleted </span><Time value={deleted} now={Math.max(Date.parse(asOf), Date.parse(deleted))} timeZone={timeZone} format="ago" /></span>
      <span data-part="actions"><Button ref={button} busy={state === "busy"} busyLabel="Restoring…" onClick={() => void restore()} aria-label={`Restore ${recordKey ?? title}`}>Restore</Button></span>
      {failed ? <span data-part="wrong" role="alert">{failed}</span> : null}
    </li>
  );
}
