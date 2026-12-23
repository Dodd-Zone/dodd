// The dashboard's single-key shortcuts (n, 1-6, j, k, r, /, m, e, o) and the one switch that turns them off.
// They are on by default; the switch is a per-browser preference, kept in localStorage like the other
// dashboard preferences (`dodd.*` keys, e.g. the collapsed Jobs sections), so it survives a reload and
// a restart of the dashboard. WCAG 2.1.4: a single-character shortcut must be turnable off or need focus.
//
// Client-safe and pure: the storage is passed in, so scripts/shortcuts.selftest.ts runs it without a browser.
// Ctrl/Cmd+K and Escape are not single-character shortcuts and are never switched off.

/** Stored as "off" when the owner turned them off; absent means on. */
export const SHORTCUTS_KEY = "dodd.shortcuts";
/** Fired on `window` when this tab changes the switch, so every open control follows it. */
export const SHORTCUTS_EVENT = "dodd:shortcuts";

export type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): KeyStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null; // storage blocked: the shortcuts stay on, and the switch holds for this page only
  }
}

// A choice the storage would not keep (blocked, full, a private window) holds for the page: it is the answer
// from then on, even when the storage still reads, until a write succeeds again.
const NO_STORAGE = {};
const held = new WeakMap<object, boolean>();

/** Whether the single-key shortcuts are on. */
export function shortcutsOn(storage: KeyStorage | null = browserStorage()): boolean {
  const kept = held.get(storage ?? NO_STORAGE);
  if (kept !== undefined) return kept;
  if (!storage) return true;
  try {
    return storage.getItem(SHORTCUTS_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Turn the single-key shortcuts on or off for this browser. */
export function setShortcutsOn(on: boolean, storage: KeyStorage | null = browserStorage()): void {
  const owner = storage ?? NO_STORAGE;
  try {
    if (!storage) throw new Error("no storage");
    if (on) storage.removeItem(SHORTCUTS_KEY);
    else storage.setItem(SHORTCUTS_KEY, "off");
    held.delete(owner);
  } catch {
    held.set(owner, on);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SHORTCUTS_EVENT));
}

/** The parts of a keydown event that decide whether a single-key shortcut may act. */
export interface KeyLike {
  defaultPrevented?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
}

/** A field the person is typing in: a letter there is text, never a shortcut. */
export function isTypingTarget(target: unknown): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el !== "object") return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable === true;
}

/**
 * Whether a plain key press may run a single-key shortcut: the shortcuts are on, no one has handled the key,
 * no modifier is held, and the focus is not in a field.
 */
export function singleKeyAllowed(e: KeyLike, storage: KeyStorage | null = browserStorage()): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (isTypingTarget(e.target)) return false;
  return shortcutsOn(storage);
}

/**
 * For a page's own key handler (Inbound, Library): a single-character key is a shortcut and goes through
 * singleKeyAllowed, so the switch turns it off; a named key (Enter, Escape) stays on, but is still not taken
 * from a field, from a dialog above the page or from a press with a modifier.
 */
export function pageKeyAllowed(e: KeyLike & { key: string }, storage: KeyStorage | null = browserStorage()): boolean {
  if ((e.target as Partial<Element> | null)?.closest?.(".modal-backdrop")) return false;
  if (e.key.length === 1) return singleKeyAllowed(e, storage);
  return !(e.ctrlKey || e.metaKey || e.altKey) && !isTypingTarget(e.target);
}

/**
 * The position a j or k press moves from: the row that has focus, else the last one the keys selected.
 * Returns the position to move to, kept inside `count` rows.
 */
export function stepRow(focused: number, selected: number, delta: 1 | -1, count: number): number {
  const from = focused >= 0 ? focused : selected;
  return Math.max(0, Math.min(count - 1, from + delta));
}

/** One agenda row as it is rendered: in a folded group it is not visible until the group is opened. */
export interface AgendaRow {
  visible: boolean;
  focused: boolean;
}

/**
 * The agenda row (an index into `rows`, in render order) a j or k press moves to, or null when no row is
 * shown. Only the rows that are shown take part, so a closed group is skipped and an opened one is walked;
 * the move starts from the focused row, else from `selected` (an index into `rows`, -1 for none).
 */
export function stepAgenda(rows: AgendaRow[], selected: number, delta: 1 | -1): number | null {
  const shown = rows.map((r, index) => ({ r, index })).filter(({ r }) => r.visible);
  if (!shown.length) return null;
  const at = shown.findIndex(({ r }) => r.focused);
  const from = shown.findIndex(({ index }) => index === selected);
  return shown[stepRow(at, from, delta, shown.length)].index;
}

/** Whether the focus is inside `region` (the agenda keys j and k act only there). */
export function focusWithin(region: { contains(node: never): boolean } | null | undefined, active: unknown): boolean {
  return !!region && !!active && region.contains(active as never);
}
