"use client";

// The Library as a document register (Q86, frames 0136 and 0141): one row per
// document, with its type, status, where it lives and when it changed. The
// day-by-day feed is the other view of the same list (LibraryShell's
// Register / Feed switch). Rows open the reader; the open row is marked.
//
// Revision and citation columns (frame 0136) need the document engine (Q87):
// the reader's inspector carries a placeholder for them, not the table.

import { useMemo } from "react";

import { Icon, type IconName } from "@/components/ui/Icon";
import { DeleteNoteButton } from "@/components/library/DeleteNoteButton";
import { ago, displayTitle, kindLabel, summaryText } from "@/lib/format/display";
import type { Item as ScanItem } from "@/lib/scan";

/** An item's kind as an icon: neutral, so the list reads by shape and word, not hue. */
export const KIND_ICON: Record<string, IconName> = {
  report: "file",
  mission: "flag",
  initiative: "flag",
  session: "terminal",
  review: "file",
  lab: "tool",
  intel: "eye",
  decision: "decision",
  learning: "bulb",
  lesson: "bulb",
  project: "layers",
  "inbox-item": "inbox",
  investigation: "search",
  "ops-job": "job",
  doc: "book",
};

/** The folder an item sits in, as the register's Location column: vault/learnings, not the whole path. */
export function locationOf(id: string): string {
  const parts = id.split("/");
  parts.pop();
  return parts.slice(0, 3).join(" / ") || "content";
}

export function LibraryRegister({
  items,
  activeId,
  now,
  onOpen,
  onProcess,
  onDeleted,
}: {
  items: ScanItem[];
  activeId: string | null;
  now: number;
  onOpen: (id: string) => void;
  onProcess: (id: string) => void;
  onDeleted: () => void;
}) {
  const rows = useMemo(
    () =>
      items.map((it) => ({
        it,
        title: displayTitle(it),
        summary: summaryText(it.summary, 160),
        kind: kindLabel(it.kind),
        where: locationOf(it.id),
        age: ago(it.mtime, now),
        unread: it.kind === "report" && !it.reviewed,
      })),
    [items, now],
  );
  const actions = items.some((it) => it.kind === "inbox-item");

  return (
    <table className="kn-register" aria-label="Library documents">
      <thead>
        <tr>
          <th scope="col">Document</th>
          <th scope="col">Type</th>
          <th scope="col">Status</th>
          <th scope="col">Location</th>
          <th scope="col" className="kn-num">
            Updated
          </th>
          {actions ? (
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          ) : null}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ it, title, summary, kind, where, age, unread }) => (
          <tr key={it.id} data-item-id={it.id} data-selected={it.id === activeId ? "true" : undefined}>
            <td className="kn-name">
              <button className="lib-row-hit" onClick={() => onOpen(it.id)} title={summary || title} aria-current={it.id === activeId ? "true" : undefined}>
                <Icon name={KIND_ICON[it.kind] ?? "file"} />
                <span className="tx">
                  <b>{title}</b>
                  {summary ? <small>{summary}</small> : null}
                </span>
                {unread ? <span className="lib-unread" role="img" aria-label="unread" title="unread" /> : null}
              </button>
            </td>
            <td data-label="Type">{kind}</td>
            <td data-label="Status">
              {it.status ? <span className="kn-tag" title={it.status}>{it.status}</span> : it.kind === "report" && it.job ? <span className="kn-quiet">{it.job}</span> : <span className="kn-quiet">&mdash;</span>}
            </td>
            <td className="kn-where" data-label="In" title={it.id}>
              {where}
            </td>
            <td className="kn-num" data-label="Updated">
              {age}
            </td>
            {actions ? (
              <td className="kn-actions">
                {it.kind === "inbox-item" ? (
                  <>
                    <button className="s-btn" data-variant="ghost" onClick={() => onProcess(it.id)}>
                      Process
                    </button>
                    {/^inbox\/[^/]+\.md$/.test(it.id) ? <DeleteNoteButton id={it.id} title={title} onDeleted={onDeleted} /> : null}
                  </>
                ) : null}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
