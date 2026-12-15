// Grouped data table.
//
// Five Inbound sources needed a table each, and none of them should have
// invented its own. This is the shared shell: sticky column headers, sticky
// group headers, one designated fill column, and a per-source `columns`
// definition that says what each source actually shows.
//
// The important constraint it enforces is that GROUPING IS PART OF THE
// TABLE, not something a caller assembles by interleaving fragments. Every
// Inbound source wants a different grouping (calendar by day, Jira by
// project, GitHub by repo) and the previous page had none at all — 148 rows
// in one flat list. Making `groupBy` a required prop means a table cannot be
// built without deciding how it groups; pass `() => ""` to opt out, and that
// reads as a decision in a diff.
//
// Groups are COLLAPSIBLE. With 80 GitHub rows across a dozen repos, or a long
// build list, being able to fold a group you are not working on is the
// difference between a table you can scan and a wall. Collapse state is local
// and per-group, keyed by group name so it survives re-renders but not
// navigation — a fold is a reading aid, not a preference worth persisting.
//
// This makes the table a client component. The Inbound page stays a server
// component and passes plain JSON rows down; only the column definitions
// (which contain functions) live on the client side of the boundary.

"use client";

import { useState, type ReactNode } from "react";

export interface Column<T> {
  /** Column header. Empty string renders an unlabelled column. */
  header: string;
  /** Keep the header for screen readers only (a column of row buttons). */
  headerHidden?: boolean;
  /** Cell contents. */
  cell: (row: T) => ReactNode;
  /** The single column that absorbs slack. Exactly one per table. */
  fill?: boolean;
  /** Right-aligned tabular numerals — times, counts, ages. */
  numeric?: boolean;
  /** Machine value: ids, keys, numbers, branches. */
  mono?: boolean;
  /** Secondary tone. */
  dim?: boolean;
  /** Drop this column when every row carries the same value.
   *
   *  A column of 38 identical cells costs horizontal space and reader
   *  attention while carrying no information. Jira priority is "Normal" on
   *  all 38 rows because nothing here sets it; GitHub state is "open" on all
   *  80 because the query filters to open. Both are worth showing the moment
   *  they start to vary, and worth nothing until then — so the decision is
   *  made from the data on each render rather than guessed once here.
   *
   *  Requires `constantKey` to say what "the same value" means for the cell. */
  hideWhenConstant?: boolean;
  /** Comparable value for hideWhenConstant. */
  constantKey?: (row: T) => string;
  /** Secondary column, dropped on narrow screens (under 760px) so the key,
   *  the title, the status and the row's action still fit a phone. */
  optional?: boolean;
  className?: string;
}

export function DataTable<T>({
  rows,
  columns: allColumns,
  groupBy,
  groupLabel,
  rowKey,
  empty,
  initialCollapsed,
  rowState,
}: {
  rows: T[];
  columns: Column<T>[];
  /** Group key for a row. Return "" from every row for a flat table —
   *  an explicit choice rather than an omission. */
  groupBy: (row: T) => string;
  /** Display form of a group key. Defaults to the key itself. */
  groupLabel?: (key: string, rows: T[]) => ReactNode;
  rowKey: (row: T, index: number) => string;
  /** Shown in place of the table when there are no rows. Required and
   *  required to be specific — see the render contract in async.tsx. */
  empty: ReactNode;
  /** Group keys that start folded. */
  initialCollapsed?: string[];
  /** A per-row state for styling (data-state on the <tr>), e.g. "archived". */
  rowState?: (row: T) => string | undefined;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(initialCollapsed ?? []));

  if (!rows.length) return <div className="s-empty">{empty}</div>;

  // Drop columns whose value never varies across the rows actually shown.
  const columns = allColumns.filter((c) => {
    if (!c.hideWhenConstant || !c.constantKey || rows.length < 2) return true;
    const first = c.constantKey(rows[0]);
    return rows.some((r) => c.constantKey!(r) !== first);
  });

  // Preserve the caller's ordering; group boundaries follow it rather than
  // re-sorting, so a source that has already ordered its rows (calendar by
  // start time, Jira by updated) keeps that order inside each group.
  const groups: { key: string; rows: T[] }[] = [];
  for (const row of rows) {
    const key = groupBy(row);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, rows: [row] });
  }
  const grouped = groups.length > 1 || groups[0]?.key !== "";

  return (
    <table className="tbl">
      <thead>
        <tr>
          {columns.map((c, i) => (
            <th key={i} className={cls(c)}>
              {c.headerHidden ? <span className="sr-only">{c.header}</span> : c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => {
          const folded = collapsed.has(g.key);
          return (
            <FragmentGroup
              key={g.key}
              grouped={grouped}
              label={groupLabel ? groupLabel(g.key, g.rows) : g.key}
              count={g.rows.length}
              span={columns.length}
              folded={folded}
              onToggle={() =>
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  if (next.has(g.key)) next.delete(g.key);
                  else next.add(g.key);
                  return next;
                })
              }
            >
              {folded
                ? null
                : g.rows.map((row, i) => (
                    // data-row-key lets a page find rows in display order (keyboard navigation).
                    <tr key={rowKey(row, i)} data-row-key={rowKey(row, i)} data-state={rowState?.(row)}>
                      {columns.map((c, ci) => (
                        <td key={ci} className={cls(c)}>
                          {c.cell(row)}
                        </td>
                      ))}
                    </tr>
                  ))}
            </FragmentGroup>
          );
        })}
      </tbody>
    </table>
  );
}

function FragmentGroup({
  grouped,
  label,
  count,
  span,
  folded,
  onToggle,
  children,
}: {
  grouped: boolean;
  label: ReactNode;
  count: number;
  span: number;
  folded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      {grouped && (
        <tr className="tbl-group">
          <th colSpan={span}>
            <button
              type="button"
              className="tbl-group-toggle"
              onClick={onToggle}
              aria-expanded={!folded}
            >
              <Caret open={!folded} />
              {label}
              <span className="tbl-group-count">{count}</span>
            </button>
          </th>
        </tr>
      )}
      {children}
    </>
  );
}

/** Disclosure caret. Rotated with CSS so the open/closed transition is a
 *  single transform rather than two different glyphs. */
export function Caret({ open }: { open: boolean }) {
  return (
    <svg
      className="tbl-caret"
      data-open={open ? "true" : undefined}
      width="9"
      height="9"
      viewBox="0 0 10 10"
      aria-hidden
    >
      <path d="M3 1.5 L7 5 L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function cls<T>(c: Column<T>): string | undefined {
  return (
    [
      c.fill && "tbl-fill",
      c.numeric && "tbl-num",
      c.mono && "tbl-mono",
      c.dim && "tbl-dim",
      !c.fill && !c.mono && "tbl-nowrap",
      c.optional && "tbl-opt",
      c.className,
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

/** External link for a table's title column. Inbound rows all point at
 *  something outside the app (Jira, GitHub, Slack, Meet), so this is the
 *  default title cell rather than a special case. */
export function TableLink({ href, title, children }: { href?: string; title?: string; children: ReactNode }) {
  const text = title ?? (typeof children === "string" ? children : undefined);
  if (!href) {
    return (
      <span className="tbl-link" title={text}>
        {children}
      </span>
    );
  }
  return (
    <a className="tbl-link" href={href} target="_blank" rel="noopener noreferrer" title={text}>
      {children}
    </a>
  );
}
