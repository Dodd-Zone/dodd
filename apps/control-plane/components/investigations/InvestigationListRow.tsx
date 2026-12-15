"use client";

// One row of the Investigations register (frame 0184): the investigation (title, folder name,
// pinned), its status, the candidate-cause and evidence counts, its linked tickets and when it was
// last reviewed (late in amber). The row is one button that selects the investigation, which opens
// beside the list. Styles: app/styles/investigations-board.css.

import type { InvestigationRow, TriageStatus } from "@/lib/types";
import { ago } from "@/lib/format/display";

const STATUS: Record<TriageStatus, { glyph: string; word: string }> = {
  open: { glyph: "○", word: "Open" },
  active: { glyph: "◐", word: "Active" },
  resolved: { glyph: "✓", word: "Resolved" },
};

/** A review is late after two weeks; a resolved investigation is never late. */
export const REVIEW_LATE_DAYS = 14;

export function reviewState(row: Pick<InvestigationRow, "triage">, now: number = Date.now()): { text: string; late: boolean } {
  const at = row.triage.lastReviewed ? Date.parse(row.triage.lastReviewed) : NaN;
  if (!Number.isFinite(at)) return { text: row.triage.status === "resolved" ? "—" : "never", late: row.triage.status !== "resolved" };
  const days = Math.floor((now - at) / 86_400_000);
  const text = days < 1 ? "today" : days < 30 ? `${days}d ago` : ago(at, now);
  return { text, late: row.triage.status !== "resolved" && days >= REVIEW_LATE_DAYS };
}

export function InvestigationListRow({
  row,
  selected,
  onSelect,
  now = Date.now(),
}: {
  row: InvestigationRow;
  selected: boolean;
  onSelect: () => void;
  /** The instant the age is measured from (a test passes a fixed one). */
  now?: number;
}) {
  const status = row.triage.status;
  const s = STATUS[status];
  const linked = row.triage.linked;
  const review = reviewState(row, now);
  return (
    <button
      type="button"
      className={`card-item inv-row ${selected ? "selected" : ""}`}
      data-slug={row.slug}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
    >
      <span className="inv-cell inv-cell-title">
        <span className="inv-row-title">{row.title}</span>
        <span className="inv-row-key mono">
          {row.slug}
          {row.pinned ? <span className="inv-pin" title="pinned"> ★ pinned</span> : null}
        </span>
      </span>
      <span className="inv-cell inv-cell-status">
        <span className="inv-status" data-status={status}>
          <span aria-hidden="true">{s.glyph}</span> {s.word}
        </span>
      </span>
      <span className="inv-cell inv-cell-num" data-label="causes" title="candidate causes" aria-label={`${row.candidateCount} candidate causes`}>{row.candidateCount}</span>
      <span className="inv-cell inv-cell-num" data-label="evidence" title="evidence items" aria-label={`${row.evidenceCount} evidence items`}>{row.evidenceCount}</span>
      <span className="inv-cell inv-cell-tickets mono" data-label="Tickets">
        {linked.length ? <>{linked[0]}{linked.length > 1 ? ` +${linked.length - 1}` : ""}</> : <span className="soft">none</span>}
      </span>
      <span className="inv-cell inv-cell-reviewed" data-label="Last reviewed" data-late={review.late || undefined}>
        {review.late && review.text !== "never" ? <span aria-hidden="true">△ </span> : null}
        {review.text}
      </span>
    </button>
  );
}
