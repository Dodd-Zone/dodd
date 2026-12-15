"use client";

// The Inbound tab body (frames 0106, 0108, 0109, 0110): a search box, the source's filters, the register
// and, beside it, the selected record's inspector.
//
// Archiving a row hides it from this tab, the tab counts and the nav badge,
// until the row shows new activity (lib/data/inbound-archive.ts); a row that
// came back is marked "Returned". The action is "Archive in Dodd": it changes
// nothing at the source, and the notice it leaves offers Undo. An owner-decision
// row is the same record as its item in Review: the inspector says so and links
// there, and warns that archiving it here takes it out of Review too (until it
// is restored or shows new activity) without resolving the decision. Keys, when
// focus is not in a text field:
//   j / k   move the selection down / up
//   e       archive the selected row (restore it when showing archived rows)
//   o, Enter open the selected row's link
//   Escape  clear the selection
// The page is server-rendered, so after a change router.refresh() re-reads the
// feed and every count moves together.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { InboundRow } from "@/lib/data/inbound";
import type { SourceTab } from "@/components/inbound/sources";
import { SourceTable } from "@/components/inbound/tables";
import type { Column } from "@/components/primitives/table";
import { Chip } from "@/components/primitives/section";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { safeExternalHref } from "@/lib/safe-href";
import { shortcutsOn } from "@/lib/shortcuts";

/** What archiving does, said before it is done (the button's title and the inspector's foot). */
const ARCHIVE_EFFECT = "Archive in Dodd hides the record here; it returns if it gets new activity. It changes nothing at the source.";
const ARCHIVE_DECISION = "Archive in Dodd: removes the request from Inbound and Review until restored or new activity. The source is unchanged.";

/** The archive entry a change replaced (lib/data/inbound-archive.ts), kept for Undo. */
type ArchiveEntry = { archivedAt: string; activityAt: string | null } | null;

async function postArchive(source: string, row: InboundRow, archived: boolean, previous: ArchiveEntry = null): Promise<ArchiveEntry> {
  const res = await fetch("/api/inbound/archive", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ source, key: row.key, archived, activityAt: row.age_iso ?? null, ...(previous ? { previous } : {}) }),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer?.error || `HTTP ${res.status}`);
  return answer?.previous ?? null;
}

/** The words a row's host-side state adds to the provider's own cells. */
export function RecordMarks({ row }: { row: InboundRow }) {
  if (!row.decision && !row.returned && !row.archived) return null;
  return (
    <span className="ib-marks">
      {row.decision ? <Chip tone="warn" icon="warning" title="The source asked for your decision. Decide it in Review."><span className="ib-mark-word">Owner decision</span></Chip> : null}
      {row.returned ? <Chip tone="accent" icon="refresh" title="Archived earlier; the source shows new activity."><span className="ib-mark-word">Returned</span></Chip> : null}
      {row.archived ? <Chip quiet icon="archive" title="Archived"><span className="ib-mark-word">Archived</span></Chip> : null}
    </span>
  );
}

export function InboundBoard({ tab, rows, filter }: { tab: SourceTab; rows: InboundRow[]; filter: string }) {
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  // "Show them" on the Returned banner: only the records that came back.
  const [onlyReturned, setOnlyReturned] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The last archive, with its Undo: the row as it was and the archive entry it replaced (a returned row's earlier archive),
  // so Undo puts back exactly what was there.
  const [undo, setUndo] = useState<{ row: InboundRow; previous: ArchiveEntry } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Where focus goes once an archived row has left the list: the next row (or the one before it), on the same kind of control.
  const pendingFocus = useRef<{ gone: string; next: string[]; control: "done" | "details" } | null>(null);

  const archivedCount = rows.filter((r) => r.archived).length;
  const returnedCount = rows.filter((r) => r.returned && !r.archived).length;
  // "Show them" lasts only while records are still returned: once the last one is done, the register is the source's again.
  const onlyRet = onlyReturned && returnedCount > 0;
  const needle = query.trim().toLowerCase();
  const shown = useMemo(() => {
    const live = onlyRet ? rows.filter((r) => r.returned && !r.archived) : showArchived ? rows : rows.filter((r) => !r.archived);
    return needle ? live.filter((r) => `${r.title ?? ""} ${r.key} ${r.srcLabel}`.toLowerCase().includes(needle)) : live;
  }, [rows, showArchived, onlyRet, needle]);
  const byKey = useMemo(() => new Map(shown.map((r) => [r.key, r])), [shown]);

  // Rows in display order, as the table rendered them (groups, sort).
  const orderedKeys = useCallback(
    () => [...(box.current?.querySelectorAll<HTMLElement>("tr[data-row-key]") ?? [])].map((el) => el.dataset.rowKey ?? ""),
    [],
  );

  const toggle = useCallback(
    async (row: InboundRow, control: "done" | "details" | null = null) => {
      setBusy(row.key);
      setError(null);
      try {
        const keys = orderedKeys();
        const at = keys.indexOf(row.key);
        const previous = await postArchive(tab.id, row, !row.archived);
        // Restoring a row ends its own Undo only; another row's archive keeps its notice.
        setUndo((u) => (row.archived ? (u?.row.key === row.key ? null : u) : { row, previous }));
        if (control && at >= 0) pendingFocus.current = { gone: row.key, next: [...keys.slice(at + 1), ...keys.slice(0, at).reverse()], control };
        router.refresh();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [tab.id, router, orderedKeys],
  );

  const undoArchive = useCallback(
    async ({ row, previous }: { row: InboundRow; previous: ArchiveEntry }) => {
      setBusy(row.key);
      setError(null);
      try {
        await postArchive(tab.id, row, false, previous);
        setUndo(null);
        router.refresh();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [tab.id, router],
  );

  // After the page re-read the feed: if the archived row left the list, focus moves to the next row's control (it would
  // otherwise fall to the page, because the button it was on is gone).
  useEffect(() => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    if (shown.some((r) => r.key === p.gone)) return; // still listed (Archived is shown): its button is still there
    const root = box.current;
    if (!root) return;
    const sel = p.control === "done" ? ".ib-archive" : 'button[aria-label^="Details:"]';
    for (const k of p.next) {
      const el = root.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(k)}"] ${sel}`);
      if (el) return el.focus();
    }
    root.querySelector<HTMLElement>('input[type="search"]')?.focus();
  }, [shown]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1 && !shortcutsOn()) return; // j, k, e and o can be switched off; Enter and Escape stay
      const keys = orderedKeys();
      const at = selected ? keys.indexOf(selected) : -1;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const next = e.key === "j" ? Math.min(keys.length - 1, at + 1) : Math.max(0, at - 1);
        if (keys[next]) setSelected(keys[next]);
      } else if (e.key === "e" && selected) {
        const row = byKey.get(selected);
        if (!row) return;
        e.preventDefault();
        // Move the selection to the next row first, so e-e-e clears a list.
        const after = keys[at + 1] ?? keys[at - 1] ?? null;
        setSelected(after);
        void toggle(row);
      } else if ((e.key === "o" || e.key === "Enter") && selected) {
        const url = safeExternalHref(byKey.get(selected)?.url);
        if (url) {
          e.preventDefault();
          window.open(url, "_blank", "noopener,noreferrer");
        }
      } else if (e.key === "Escape" && selected) {
        setSelected(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, byKey, orderedKeys, toggle]);

  // Highlight and scroll the selected row (the table owns its own markup).
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    root.querySelectorAll("tr[data-selected]").forEach((el) => el.removeAttribute("data-selected"));
    if (!selected) return;
    const el = root.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(selected)}"]`);
    if (el) {
      el.setAttribute("data-selected", "true");
      el.scrollIntoView({ block: "nearest" });
    }
  });

  const marked = rows.some((r) => r.decision || r.returned || r.archived);
  const recordColumn: Column<InboundRow> = { header: "Record", cell: (r) => <RecordMarks row={r} />, className: "ib-col-record" };
  const archiveColumn: Column<InboundRow> = {
    header: "Archive",
    headerHidden: true,
    cell: (r) => (
      <button
        type="button"
        className="ib-archive"
        onClick={() => toggle(r, "done")}
        disabled={busy === r.key}
        title={r.archived ? "Restore to Inbound" : r.decision ? ARCHIVE_DECISION : ARCHIVE_EFFECT}
        aria-label={r.archived ? `Restore: ${r.title ?? r.key}` : `Archive in Dodd: ${r.title ?? r.key}`}
      >
        <Icon name="archive" />
        <span className="ib-archive-label">{busy === r.key ? "…" : r.archived ? "Restore" : "Archive in Dodd"}</span>
      </button>
    ),
    className: "tbl-nowrap ib-col-done",
  };

  // The record's foot (frame 0159): what archiving does in one sentence, then the way to the source and Archive in Dodd. A record
  // the source asked the owner to decide is the same record as the item in Review: the callout says so, links there, and warns
  // that archiving takes it out of both queues.
  const inspectorActions = (r: InboundRow) => (
    <div className="ibd-actions">
      {r.decision ? (
        <p className="ib-callout" data-tone="warn">
          This is the same record as the item in Review. Archiving it in Dodd removes it from Inbound and Review until you restore it or it
          gets new activity, and does not resolve the decision.{" "}
          <Link href="/review">Open in Review</Link>
        </p>
      ) : null}
      {r.returned ? <p className="ib-callout" data-tone="accent">Archived earlier. The source shows new activity, so it is back in the register.</p> : null}
      <div className="ibd-actions-foot">
        <p className="ibd-effect">
          {r.archived ? `Restoring puts the record back in the register${r.decision ? " and in Review" : ""}.` : ARCHIVE_EFFECT}
        </p>
        <div className="ibd-actions-row">
          {safeExternalHref(r.url) ? (
            <a className="c-btn c-btn--secondary c-btn--lg" href={safeExternalHref(r.url)!} target="_blank" rel="noopener noreferrer">
              <span>Open at {r.srcLabel} ↗</span>
            </a>
          ) : null}
          <Button variant="primary" size="lg" disabled={busy === r.key} onClick={() => toggle(r, "details")}>
            {r.archived ? "Restore" : "Archive in Dodd"}
          </Button>
        </div>
      </div>
    </div>
  );

  // Archived is a switch, not a filter chip (a state you turn on, with its count).
  const filterTail = (
    <button type="button" role="switch" aria-checked={showArchived} className="ib-switch" onClick={() => { setShowArchived((v) => !v); setOnlyReturned(false); }}>
      <span className="ib-switch-track" aria-hidden="true" />
      Archived
      <span className="ib-seg-count">{archivedCount}</span>
    </button>
  );

  const search = (
    <label className="ibd-search">
      <Icon name="search" />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Filter titles and keys…"
        aria-label={`Filter ${tab.label} records by title or key`}
      />
      <span className="ibd-search-count" aria-live="polite">{needle ? `${shown.length} of ${rows.length - (showArchived ? 0 : archivedCount)}` : ""}</span>
    </label>
  );

  return (
    <div ref={box} className="ib-board">
      {error && <p className="ib-error" role="alert">Archive failed: {error}</p>}
      {undo && (
        <p className="ib-returned ib-undo" role="status">
          <Icon name="archive" size={14} />
          <span>
            Archived in Dodd · source unchanged{undo.row.decision ? " · also out of Review until restored or new activity" : ""}: {undo.row.title ?? undo.row.key}
          </span>
          <button type="button" className="ib-returned-act" disabled={busy === undo.row.key} onClick={() => void undoArchive(undo)}>Undo</button>
        </p>
      )}
      {returnedCount > 0 && (
        <p className="ib-returned" role="status" data-tone="warn">
          <Icon name="warning" size={14} />
          <span>{returnedCount === 1 ? "1 record returned after new activity" : `${returnedCount} records returned after new activity`}</span>
          <button type="button" className="ib-returned-act" onClick={() => setOnlyReturned((v) => !v)}>{onlyRet ? "Show all" : "Show them"}</button>
        </p>
      )}
      {needle && !shown.length ? (
        <>
          <div className="ib-toolbar">{search}{filterTail}</div>
          <EmptyBlock title={`No records match “${query.trim()}”`} actions={<Button onClick={() => setQuery("")}>Clear the search</Button>}>
            Searched the titles and keys of the {showArchived ? "active and archived" : "active"} records in {tab.label}.
          </EmptyBlock>
        </>
      ) : (
        <div className="ib-table-tile">
          <SourceTable
            rows={shown}
            tab={tab}
            filter={filter}
            extras={{ extra: [...(marked ? [recordColumn] : []), archiveColumn], rowState: (r) => (r.archived ? "archived" : undefined), inspectorActions, search, filterTail }}
          />
        </div>
      )}
      <p className="ib-keys">
        <kbd>j</kbd> <kbd>k</kbd> move · <kbd>e</kbd> archive in Dodd · <kbd>o</kbd> open
      </p>
    </div>
  );
}
