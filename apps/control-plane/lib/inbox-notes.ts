// The Inbox page's note rows and search (app/inbox, components/inbox/InboxView.tsx). Pure and client-safe;
// pinned by scripts/j-more.selftest.ts.

import { stampInZone, zoneLabel } from "@/lib/zone-time";

export interface InboxNoteRow {
  id: string;
  title: string;
  text: string;
  /** When it was captured (ISO). */
  when: string;
}

/** The notes whose title or text contain every word of the query (case-insensitive). */
export function filterNotes(notes: InboxNoteRow[], query: string): InboxNoteRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return notes;
  return notes.filter((n) => {
    const hay = `${n.title}\n${n.text}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Where the old /library?view=inbox goes: the Inbox, with the note that was open when it is one of its notes. */
export const inboxHref = (item?: string) => (item && /^inbox\/[^/\\]+\.md$/.test(item) ? `/inbox?note=${encodeURIComponent(item)}` : "/inbox");

/** A note that was already processed into tasks, as the Inbox shows its result again (errata E5): what it became. */
export interface ProcessedNote {
  note: string;
  archivedAs: string;
  /** The tasks it became that still exist. */
  tasks: { id: string; key?: string; title: string }[];
  /** What is left in the brain dump and how many tasks are open, read now. */
  counts: { inbox: number; openTasks: number };
}

/** The file name a person knows a note by: "inbox/2026-12-12-note-5.md" -> "note-5" (the date is shown beside it). */
export const noteKey = (id: string) => id.replace(/^inbox\//, "").replace(/\.md$/, "").replace(/^\d{4}-\d{2}-\d{2}-/, "");

/** When a note was captured, on the workspace's clock: "2026-12-12T09:12:00.000Z" in Asia/Yerevan ->
 *  "2026-12-12 13:12" (V60-59: slicing the UTC text showed captures four hours early, with no zone). */
export const noteStamp = (iso: string, timeZone?: string) => stampInZone(iso, timeZone) || iso;

/** The same, naming its zone: "2026-12-12 13:12 GMT+4". */
export const noteStampZoned = (iso: string, timeZone?: string) => {
  const stamp = stampInZone(iso, timeZone);
  return stamp ? `${stamp} ${zoneLabel(iso, timeZone)}` : iso;
};

/** The part of a note's text after its title (a capture "name: rest" keeps the name as the title), on one line, cut at 140. */
export function noteExcerpt(n: Pick<InboxNoteRow, "title" | "text">): string {
  const head = n.title.replace(/…$/, "");
  const rest = (n.text.startsWith(head) ? n.text.slice(head.length).replace(/^[:\s-]+/, "") : n.text).replace(/\s+/g, " ").trim();
  return rest.length > 140 ? `${rest.slice(0, 140)}…` : rest;
}
