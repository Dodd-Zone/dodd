// What is typed in the editor of a captured note and not saved yet, kept in this browser under the note's name. It outlives the form it was
// typed in: another width, another page, a reload, a dashboard that was closed. It goes when it is saved or discarded.

import type { InboxNoteDoc } from "@/lib/api-client";

export interface NoteDraft {
  /** The note as it was read. */
  doc: InboxNoteDoc;
  name: string;
  title: string;
  body: string;
  props: { key: string; value: string }[];
  /** `props` as they were read. */
  read: { key: string; value: string }[];
  newKey: string;
  newValue: string;
}

/** What the browser's storage would not take: it holds until the page is loaded again. */
const refused = new Map<string, NoteDraft>();
const keyOf = (id: string) => `dodd.note-draft:${id}`;

/** Something in the form is not what was read. */
export const isTyped = ({ doc, name, title, body, props, read, newKey, newValue }: NoteDraft): boolean =>
  name !== doc.name || title !== doc.title || body !== doc.body || Boolean(newKey || newValue) || JSON.stringify(props) !== JSON.stringify(read);

export function noteDraft(id: string): NoteDraft | null {
  const held = refused.get(id);
  if (held) return held;
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(id)) ?? "null") as NoteDraft | null;
    return kept?.doc && Array.isArray(kept.props) ? kept : null;
  } catch {
    return null; // no storage, or not ours
  }
}

/** Keeps the form if something is typed in it, and nothing otherwise. */
export function keepNoteDraft(id: string, draft: NoteDraft | null): void {
  const typed = draft && isTyped(draft) ? draft : null;
  refused.delete(id);
  try {
    if (typed) localStorage.setItem(keyOf(id), JSON.stringify(typed));
    else localStorage.removeItem(keyOf(id));
  } catch {
    if (typed) refused.set(id, typed);
  }
}
