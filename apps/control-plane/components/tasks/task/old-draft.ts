// Notes that the task editor before this panel kept in a browser: typed there, and not saved. They are taken over once, when the task opens.

const keyOf = (id: string) => `dodd.task-draft.${id}`;

/** Takes them out of the browser. `base`: the saved notes they were typed over, or null where that was not kept yet. */
export function takeOldDraft(id: string): { text: string; base: string | null } | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(keyOf(id));
    localStorage.removeItem(keyOf(id));
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const kept = JSON.parse(raw) as { v?: unknown; text?: unknown; base?: unknown } | null;
    if (kept?.v === 1 && typeof kept.text === "string") return { text: kept.text, base: typeof kept.base === "string" ? kept.base : null };
  } catch {
    // The text itself, from the first form of it.
  }
  return { text: raw, base: null };
}
