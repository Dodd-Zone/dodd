"use client";

// The Investigations board: one column per triage status, one card per
// investigation. Dragging a card to another column changes its status; the move
// buttons on each card do the same from the keyboard, so drag and drop is never
// the only way in. The parent owns the rows and the write (onMove), which keeps
// the optimistic update and the refetch in one place for both views.

import { useState } from "react";
import type { DragEvent } from "react";
import type { InvestigationRow, TriageStatus } from "@/lib/types";

export const BOARD_COLUMNS: { status: TriageStatus; label: string }[] = [
  { status: "open", label: "Open" },
  { status: "active", label: "Active" },
  { status: "resolved", label: "Resolved" },
];

// Resolved only grows; past this many cards the column shows the newest and a
// toggle for the rest, so the live columns stay the visual weight of the page.
const RESOLVED_VISIBLE = 6;

const DRAG_TYPE = "text/plain";

// The symptom line is raw markdown; a card shows it as text, so drop the
// emphasis and code markers and keep link text without its target.
function plainSnippet(md: string): string {
  return md
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => alias || target)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|`)/g, "")
    .trim();
}

export function InvestigationBoard({
  rows,
  selectedSlug,
  movingSlug,
  onSelect,
  onMove,
}: {
  rows: InvestigationRow[];
  selectedSlug: string | null;
  movingSlug: string | null;
  onSelect: (slug: string) => void;
  onMove: (slug: string, status: TriageStatus) => void;
}) {
  const [dragSlug, setDragSlug] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<TriageStatus | null>(null);
  const [showAllResolved, setShowAllResolved] = useState(false);

  const statusOf = (slug: string) => rows.find((r) => r.slug === slug)?.triage.status;

  function onDragStart(e: DragEvent<HTMLDivElement>, slug: string) {
    // Firefox starts no drag without data on the transfer.
    e.dataTransfer.setData(DRAG_TYPE, slug);
    e.dataTransfer.effectAllowed = "move";
    setDragSlug(slug);
  }

  function onDragEnd() {
    setDragSlug(null);
    setOverColumn(null);
  }

  function onDragOver(e: DragEvent<HTMLElement>, status: TriageStatus) {
    if (!dragSlug) return; // something other than a card (a file, text) is not droppable
    // Without preventDefault the browser treats the column as a non-target and drop never fires.
    e.preventDefault();
    e.dataTransfer.dropEffect = statusOf(dragSlug) === status ? "none" : "move";
    if (overColumn !== status) setOverColumn(status);
  }

  function onDragLeave(e: DragEvent<HTMLElement>, status: TriageStatus) {
    // dragleave also fires when crossing into a child card; only clear when the
    // pointer really left the column.
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    if (overColumn === status) setOverColumn(null);
  }

  function onDrop(e: DragEvent<HTMLElement>, status: TriageStatus) {
    e.preventDefault();
    const slug = e.dataTransfer.getData(DRAG_TYPE) || dragSlug;
    setDragSlug(null);
    setOverColumn(null);
    if (slug && statusOf(slug) && statusOf(slug) !== status) onMove(slug, status);
  }

  return (
    <div className="invb-board" role="list" aria-label="Investigations by status">
      {BOARD_COLUMNS.map((col) => {
        const cards = rows.filter((r) => r.triage.status === col.status);
        const collapsible = col.status === "resolved" && cards.length > RESOLVED_VISIBLE;
        const shown = collapsible && !showAllResolved ? cards.slice(0, RESOLVED_VISIBLE) : cards;
        const isTarget = overColumn === col.status && !!dragSlug && statusOf(dragSlug) !== col.status;
        return (
          <section
            key={col.status}
            role="listitem"
            className="invb-col"
            data-status={col.status}
            data-drop={isTarget ? "true" : undefined}
            aria-label={`${col.label}, ${cards.length}`}
            onDragOver={(e) => onDragOver(e, col.status)}
            onDragLeave={(e) => onDragLeave(e, col.status)}
            onDrop={(e) => onDrop(e, col.status)}
          >
            <header className="invb-col-head">
              <span className="invb-col-dot" aria-hidden="true" />
              <span className="invb-col-title">{col.label}</span>
              <span className="invb-col-count">{cards.length}</span>
            </header>
            <div className="invb-col-body">
              {cards.length === 0 && <div className="invb-empty">Nothing {col.label.toLowerCase()}.</div>}
              {shown.map((r) => (
                <BoardCard
                  key={r.slug}
                  row={r}
                  selected={r.slug === selectedSlug}
                  dragging={r.slug === dragSlug}
                  moving={r.slug === movingSlug}
                  onSelect={() => onSelect(r.slug)}
                  onMove={(s) => onMove(r.slug, s)}
                  onDragStart={(e) => onDragStart(e, r.slug)}
                  onDragEnd={onDragEnd}
                />
              ))}
              {collapsible && (
                <button
                  type="button"
                  className="invb-more"
                  aria-expanded={showAllResolved}
                  onClick={() => setShowAllResolved((v) => !v)}
                >
                  {showAllResolved ? "Show fewer" : `Show ${cards.length - RESOLVED_VISIBLE} more`}
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function BoardCard({
  row,
  selected,
  dragging,
  moving,
  onSelect,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  row: InvestigationRow;
  selected: boolean;
  dragging: boolean;
  moving: boolean;
  onSelect: () => void;
  onMove: (status: TriageStatus) => void;
  onDragStart: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}) {
  const current = row.triage.status;
  const targets = BOARD_COLUMNS.filter((c) => c.status !== current);
  // The title is the card's keyboard entry (a real button that opens the
  // details); the card itself only takes mouse clicks and drags. Making the whole
  // card a button would nest the move buttons inside it, which is invalid markup
  // and confuses screen readers.
  return (
    <div
      className="invb-card"
      draggable
      data-selected={selected ? "true" : undefined}
      data-dragging={dragging ? "true" : undefined}
      data-moving={moving ? "true" : undefined}
      onClick={onSelect}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      <div className="invb-card-top">
        {row.pinned && (
          <span className="invb-pin" title="pinned" aria-label="pinned">
            ★
          </span>
        )}
        <button
          type="button"
          className="invb-card-title"
          aria-pressed={selected}
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
        >
          {row.title}
        </button>
      </div>
      {row.symptom && <div className="invb-card-symptom">{plainSnippet(row.symptom)}</div>}
      <div className="invb-card-foot">
        <span className="invb-card-date">{row.date || "no date"}</span>
        {row.triage.linked.length > 0 && <span className="invb-card-meta">{row.triage.linked.length} linked</span>}
        <span className="invb-move" role="group" aria-label="Move to">
          {targets.map((t) => (
            <button
              key={t.status}
              type="button"
              className="invb-move-btn"
              disabled={moving}
              aria-label={`Move "${row.title}" to ${t.label}`}
              title={`Move to ${t.label}`}
              onClick={(e) => {
                e.stopPropagation(); // a move is not also a select
                onMove(t.status);
              }}
            >
              {t.label}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}
