// Inbox (/inbox, Work > Inbox; frames 0115, 0116, 0132 and 0157): the brain-dump notes nobody has processed yet,
// newest captured first (the order of the dates the rows show, B15), with the selected note beside the list.
// Processing and archiving are explicit actions on the note: opening it changes nothing. The page reads the
// notes here and the client view draws them; ?note=<id> is the open note and ?q= the search, so a link to
// either is shareable. A ?note= that was already processed shows its result again (never a second task).
// Replaces /library?view=inbox, which now redirects here (docs/dashboard.md).

import { InboxView } from "@/components/inbox/InboxView";
import { filterNotes, type InboxNoteRow, type ProcessedNote } from "@/lib/inbox-notes";
import { inboxNotesChecked, processedNote } from "@/lib/data/tasks";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : "");
  let notes: InboxNoteRow[] = [];
  let skipped: string[] = [];
  let error: string | null = null;
  try {
    const read = inboxNotesChecked();
    skipped = read.skipped.map((n) => n.id);
    notes = read.notes.map((n) => ({ id: n.id, title: n.title, text: n.text, when: n.captured || new Date(n.mtime).toISOString() }));
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const query = one("q").slice(0, 200);
  const note = one("note");
  const shown = filterNotes(notes, query);
  const open = notes.find((n) => n.id === note) ?? null;
  // A note that is no longer in the Inbox: if it was processed, its result (what it became), else only a notice.
  const processed: ProcessedNote | null = note && !open ? processedNote(note) : null;
  return <InboxView notes={shown} total={notes.length} query={query} open={open} missing={note !== "" && !open && !processed} processed={processed} skipped={skipped} error={error} />;
}

export const metadata = pageMeta("/inbox");
