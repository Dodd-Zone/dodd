"use client";

// What is typed about a note and not sent yet: its text, the task it is to become, and why it is archived. It stays in this browser under
// the note's address and the time it was captured, so a later note with the same name never gets it.

import { useDraft } from "@/components/page/use-draft";
import { toast } from "@/components/shell/ToastHost";
import { ChangedElsewhere } from "@/components/tasks/task/change-task";
import { getInboxNote, saveInboxNote, type InboxNoteDoc, type InboxNoteSave } from "@/lib/api-client";
import { shownTitle } from "@/lib/inbox-notes";
import type { NoteRecord } from "@/lib/pages/inbox";
import { useTyped } from "@/lib/typed-text";

export const TASK = "@task";
/** Null is a field nobody has touched: it shows what the note says. */
export interface ProcessForm {
  kind: string;
  title: string | null;
  project: string | null;
  slug: string;
  domain: string;
}
export const NO_FORM: ProcessForm = { kind: TASK, title: null, project: null, slug: "", domain: "" };

export const nameOf = ({ id, captured }: Pick<NoteRecord, "id" | "captured">) => `${id}@${captured}`;
export const useProcessForm = (note: NoteRecord) => useTyped<ProcessForm>(`note-process:${nameOf(note)}`, NO_FORM);
export const useReason = (note: NoteRecord) => useTyped(`note-archive:${nameOf(note)}`, "");

/** A new title or file name is saved, but some documents still have the old link. */
export function sayNotRelinked({ title, notRelinked }: InboxNoteDoc & { notRelinked?: string[] }): void {
  if (notRelinked?.length) toast(`“${title}” is saved, but a link to it could not be changed in ${notRelinked.join(", ")}`, { tone: "error" });
}

/** Saves over what the owner saw, and refuses where the file says something else by now. A change of anything else in it stays. */
async function saveOver(id: string, seen: (now: InboxNoteDoc) => boolean, to: Pick<InboxNoteSave, "title" | "body">): Promise<InboxNoteDoc> {
  const now = await getInboxNote(id);
  if (!seen(now)) throw new ChangedElsewhere();
  const saved = await saveInboxNote({ id, ifMtime: now.mtime, ...to });
  sayNotRelinked(saved);
  return saved;
}

/** A note without a title of its own is called by the first line of its text. */
export const renameNote = (note: NoteRecord, title: string, before: string) =>
  saveOver(note.file, (now) => (now.fields.title === undefined ? now.body === note.body : shownTitle(now.title, now.body) === before), { title });

/** The text of a note, with one Save. */
export const useNoteDraft = (note: NoteRecord, onSaved?: () => void) =>
  useDraft({ text: note.body }, { text: "text of the note" }, async ({ text = "" }, from) => {
    const saved = await saveOver(note.file, (now) => now.body === from.text, { body: text });
    onSaved?.();
    return { text: saved.body };
  }, { keep: `note:${nameOf(note)}` });
