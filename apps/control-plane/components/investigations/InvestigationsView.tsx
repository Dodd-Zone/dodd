"use client";

// Investigations workbench orchestrator. Two views over content/vault/investigations/:
//   List  — a status-filterable, pinned-first list beside the selected
//           investigation's detail pane.
//   Board — Open / Active / Resolved columns; drag a card (or use its move
//           buttons) to change status. Selecting a card opens the detail pane
//           beside the board.
// The choice is remembered per browser. Triage lives in each README's
// frontmatter; every write goes through POST /api/investigations/[slug]/triage
// and is followed by a refetch, so both views settle on what is on disk.

import { useCallback, useEffect, useMemo, useState } from "react";
import { getInvestigations, getInvestigation, setInvestigationTriage } from "@/lib/api-client";
import type { InvestigationRow, InvestigationDetail, TriageStatus } from "@/lib/types";
import { useShellUI } from "@/components/shell/shell-context";
import { InvestigationListRow } from "@/components/investigations/InvestigationListRow";
import { InvestigationDetailPane } from "@/components/investigations/InvestigationDetailPane";
import { InvestigationBoard } from "@/components/investigations/InvestigationBoard";

type StatusFilter = "all" | TriageStatus;
type ViewMode = "list" | "board";

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "active", label: "Active" },
  { id: "resolved", label: "Resolved" },
];

const VIEW_KEY = "dodd.investigations.view";

// Storage can be missing or throw (private windows, blocked site data); the
// view choice is a convenience, so any failure just means "list".
function readViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

function writeViewMode(mode: ViewMode): void {
  try {
    window.localStorage.setItem(VIEW_KEY, mode);
  } catch {
    // not remembered this time; nothing else depends on it
  }
}

export function InvestigationsView() {
  const { registerRefresh } = useShellUI();
  const [rows, setRows] = useState<InvestigationRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [mode, setMode] = useState<ViewMode>("list");
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [movingSlug, setMovingSlug] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);

  const [detail, setDetail] = useState<InvestigationDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Read after mount: the server render has no storage or URL to read, and
  // reading them during render would make the first client render disagree.
  // ?slug=<slug> (links from Overview and from a superseded banner) selects
  // that investigation.
  useEffect(() => {
    setMode(readViewMode());
    try {
      const slug = new URLSearchParams(window.location.search).get("slug");
      if (slug) setSelectedSlug(slug);
    } catch {
      // no usable URL; fall back to the default selection
    }
  }, []);

  const loadList = useCallback(async () => {
    try {
      const data = await getInvestigations();
      setRows(data);
      setError(null);
      // The list view always shows a detail, so it auto-selects the first row;
      // the board starts with none so the columns get the full width.
      setSelectedSlug((cur) => cur ?? (readViewMode() === "list" && data.length ? data[0].slug : null));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const loadDetail = useCallback(async (slug: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const d = await getInvestigation(slug);
      setDetail(d);
    } catch (e) {
      setDetailError((e as Error).message);
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedSlug) loadDetail(selectedSlug);
    else setDetail(null);
  }, [selectedSlug, loadDetail]);

  // Wire the shell Refresh chip / cross-write refresh to reload both panes.
  useEffect(() => {
    registerRefresh(() => {
      loadList();
      if (selectedSlug) loadDetail(selectedSlug);
    });
  }, [registerRefresh, loadList, loadDetail, selectedSlug]);

  // After a triage write, refetch list (pin/status may reorder) + the detail row.
  const onTriaged = useCallback(() => {
    loadList();
    if (selectedSlug) loadDetail(selectedSlug);
  }, [loadList, loadDetail, selectedSlug]);

  // Board move: show the card in its new column at once, write, then refetch so
  // the board reflects the file (or snaps back if the write failed).
  const moveTo = useCallback(
    async (slug: string, status: TriageStatus) => {
      setMoveError(null);
      setMovingSlug(slug);
      setRows((cur) =>
        cur ? cur.map((r) => (r.slug === slug ? { ...r, triage: { ...r.triage, status } } : r)) : cur,
      );
      try {
        await setInvestigationTriage(slug, { status });
      } catch (e) {
        setMoveError(`Could not move ${slug}: ${(e as Error).message}`);
      } finally {
        setMovingSlug(null);
        loadList();
        if (selectedSlug === slug) loadDetail(slug);
      }
    },
    [loadList, loadDetail, selectedSlug],
  );

  const changeMode = useCallback(
    (next: ViewMode) => {
      setMode(next);
      writeViewMode(next);
      // The list always has something open; coming from an empty board selection, open the first row.
      if (next === "list" && rows?.length) setSelectedSlug((cur) => cur ?? rows[0].slug);
    },
    [rows],
  );

  const select = useCallback((slug: string) => setSelectedSlug(slug), []);

  const visible = useMemo(() => {
    if (!rows) return [];
    if (filter === "all") return rows;
    return rows.filter((r) => r.triage.status === filter);
  }, [rows, filter]);

  const counts = useMemo(() => {
    const c = { all: 0, open: 0, active: 0, resolved: 0 };
    for (const r of rows || []) {
      c.all += 1;
      c[r.triage.status] += 1;
    }
    return c;
  }, [rows]);

  if (error && !rows) {
    return <div className="placeholder">Investigations failed to load: {error}</div>;
  }
  if (!rows) {
    return <div className="placeholder">Loading investigations…</div>;
  }

  const summary = `${counts.open} open · ${counts.active} active · ${counts.resolved} resolved`;

  const detailPane = (
    <section className="inv-detail-pane">
      {mode === "board" && (
        <div className="invb-detail-bar">
          <button type="button" className="btn tiny secondary" onClick={() => setSelectedSlug(null)}>
            Close
          </button>
        </div>
      )}
      {detailLoading && !detail ? (
        <div className="placeholder">Loading investigation…</div>
      ) : detailError ? (
        <div className="placeholder">Failed to load: {detailError}</div>
      ) : detail ? (
        <InvestigationDetailPane detail={detail} onTriaged={onTriaged} onOpenInvestigation={select} />
      ) : (
        <div className="placeholder">Select an investigation to view it.</div>
      )}
    </section>
  );

  if (mode === "board") {
    return (
      <div className="invb-page" data-detail={selectedSlug ? "open" : undefined}>
        <div className="invb-main">
          <div className="invb-head">
            <div className="inv-list-title">
              <span style={{ fontSize: 14, fontWeight: 500, letterSpacing: "-0.01em" }}>Investigations</span>
              <span className="mono soft" style={{ fontSize: 12 }}>
                {summary}
              </span>
            </div>
            <ViewToggle mode={mode} onChange={changeMode} />
          </div>
          {moveError && (
            <div className="pulse-error mono invb-error" role="alert">
              {moveError}
            </div>
          )}
          {rows.length === 0 ? (
            <div className="placeholder">No investigations yet.</div>
          ) : (
            <InvestigationBoard
              rows={rows}
              selectedSlug={selectedSlug}
              movingSlug={movingSlug}
              onSelect={select}
              onMove={moveTo}
            />
          )}
        </div>
        {selectedSlug && detailPane}
      </div>
    );
  }

  return (
    <div className="inv-page">
      <aside className="inv-list-pane">
        <div className="inv-list-head">
          <div className="invb-list-title-row">
            <div className="inv-list-title">
              <span style={{ fontSize: 14, fontWeight: 500, letterSpacing: "-0.01em" }}>Investigations</span>
              <span className="mono soft" style={{ fontSize: 12 }}>
                {summary}
              </span>
            </div>
            <ViewToggle mode={mode} onChange={changeMode} />
          </div>
          <div className="inv-filters">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`inv-filter ${filter === f.id ? "active" : ""}`}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
                <span className="inv-filter-count">{counts[f.id]}</span>
              </button>
            ))}
          </div>
        </div>

        {visible.length ? (
          <div className="inv-cols" aria-hidden="true">
            <span>Investigation</span>
            <span>Status</span>
            <span className="num">Causes</span>
            <span className="num">Evidence</span>
            <span>Tickets</span>
            <span>Last reviewed</span>
          </div>
        ) : null}
        <div className="inv-list">
          {visible.length === 0 ? (
            <div className="placeholder">No investigations {filter === "all" ? "yet" : `in "${filter}"`}.</div>
          ) : (
            visible.map((r) => (
              <InvestigationListRow
                key={r.slug}
                row={r}
                selected={r.slug === selectedSlug}
                onSelect={() => setSelectedSlug(r.slug)}
              />
            ))
          )}
        </div>
      </aside>

      {detailPane}
    </div>
  );
}

function ViewToggle({ mode, onChange }: { mode: ViewMode; onChange: (m: ViewMode) => void }) {
  return (
    <div className="invb-toggle" role="group" aria-label="View">
      {(["list", "board"] as const).map((m) => (
        <button
          key={m}
          type="button"
          className="invb-toggle-btn"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
        >
          {m === "list" ? "List" : "Board"}
        </button>
      ))}
    </div>
  );
}
