// The words and the times of an Inbox note, for the page and its panel. Pure and client-safe; pinned by scripts/inbox.selftest.ts.

import { stampInZone, zoneLabel } from "@/lib/zone-time";

/** `processed` became one or more tasks, or an item of another kind; `archived` left the Inbox and became nothing. */
export type NoteStatus = "waiting" | "processed" | "archived";

/** As long as a title may be (@dodd/tasks, updateNote and the title of a task). */
const TITLE_MAX = 200;
/** What a note is called on the page. Capturing cuts a long first line at 80 characters; the page has room for more, and the whole line stands in the text. */
export function shownTitle(title: string, body: string): string {
  const own = title.replace(/^#+\s*/, "").trim();
  if (!own.endsWith("…")) return own;
  const first = (body.trim().split("\n")[0] ?? "").replace(/^#+\s*/, "").trim();
  if (!first.startsWith(own.slice(0, -1))) return own;
  return first.length <= TITLE_MAX ? first : `${first.slice(0, TITLE_MAX - 1).replace(/\s+\S*$/, "")}…`;
}

/** Where the old /library?view=inbox goes: the Inbox, with the note that was open when it is one of its notes. */
export const inboxHref = (item?: string) => (item && /^inbox\/[^/\\]+\.md$/.test(item) ? `/inbox?note=${encodeURIComponent(item)}` : "/inbox");

/** When a note was captured: its `captured` date, or that of the file where there is none. A date written by hand names no zone and stays as it was written. */
export function capturedAt(captured: string, mtime: number): string {
  const at = Date.parse(captured);
  if (Number.isNaN(at)) return new Date(mtime).toISOString();
  return INSTANT.test(captured) || !DAY.test(captured) ? new Date(at).toISOString() : captured;
}
/** The same for "2h ago": without a zone only the day is known. */
export const agoValue = (when: string) => (INSTANT.test(when) ? when : when.slice(0, 10));

/** What the owner's own capture fields write as the source. */
const CAPTURES = new Set(["capture", "capture bar", "inbox", "widget"]);
/** Who wrote a note down: an agent names itself or its session. A note that says nothing gets no tag. */
export const sourceLabel = (source?: string) => (source ? (CAPTURES.has(source.toLowerCase()) ? "Capture" : "Agent") : undefined);

/** When a note was captured, on the workspace's clock: "2026-12-12T09:12:00.000Z" in Asia/Yerevan ->
 *  "2026-12-12 13:12" (V60-59: slicing the UTC text showed captures four hours early, with no zone). */
/** Only an instant (a time with Z or an offset) is converted. A hand-written "2026-12-12" or "2026-12-12T09:12"
 *  names no zone, so it is shown as written: reading it as UTC or as the reader's own zone would invent a time
 *  (or the day before) and make the server and the browser disagree. */
export const noteStamp = (iso: string, timeZone?: string) => (INSTANT.test(iso) ? stampInZone(iso, timeZone) : "") || asWritten(iso);

/** The same, naming its zone: "2026-12-12 13:12 GMT+4", or "2026-12-12 (no zone)" for one shown as written. */
export const noteStampZoned = (iso: string, timeZone?: string) => {
  const stamp = INSTANT.test(iso) ? stampInZone(iso, timeZone) : "";
  return stamp ? `${stamp} ${zoneLabel(iso, timeZone)}` : DAY.test(iso) ? `${asWritten(iso)} (no zone)` : iso;
};

const DAY = /^\d{4}-\d{2}-\d{2}/;
const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
/** "2026-12-12T09:12:30" or "2026-12-12 09:12:30" -> "2026-12-12 09:12"; "2026-12-12" and anything else unchanged. */
const asWritten = (s: string) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) ? s.slice(0, 16).replace("T", " ") : s;
