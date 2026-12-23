// The unsent notes draft a browser keeps for a task, and how saved notes compare.

function draftKey(id: string) {
  return `dodd.task-draft.${id}`;
}
/** An unsent notes draft kept in this browser: its text and the saved notes it was typed over (null: unknown, an older draft). */
export type Draft = { text: string; base: string | null };
export function readDraft(id: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(id));
    if (raw === null) return null;
    try {
      const d = JSON.parse(raw) as { v?: unknown; text?: unknown; base?: unknown } | null;
      if (d && typeof d === "object" && d.v === 1 && typeof d.text === "string") return { text: d.text, base: typeof d.base === "string" ? d.base : null };
    } catch {
      /* not JSON */
    }
    return { text: raw, base: null }; // a plain-text draft from before the base was stored
  } catch {
    return null;
  }
}
export function writeDraft(id: string, draft: Draft | null) {
  try {
    if (draft === null) localStorage.removeItem(draftKey(id));
    else localStorage.setItem(draftKey(id), JSON.stringify({ v: 1, ...draft }));
  } catch {
    /* storage unavailable: the textarea still holds the text */
  }
}

/** Notes as the file stores them: a reply to a notes save carries them as sent, every read without the
 *  leading newline and with one trailing newline. Compare notes only in this form. */
export function storedNotes(text: string): string {
  const rest = text.replace(/\r\n/g, "\n").replace(/^\n/, "");
  return rest && !rest.endsWith("\n") ? `${rest}\n` : rest;
}
export const sameNotes = (a: string, b: string) => storedNotes(a) === storedNotes(b);

/** The saved notes moved on under a draft (another tab, a Claude session): nothing saves until the user picks one. */
export function hasNotesConflict(body: string, base: string, saved: string): boolean {
  return !sameNotes(body, base) && !sameNotes(base, saved) && !sameNotes(body, saved);
}
