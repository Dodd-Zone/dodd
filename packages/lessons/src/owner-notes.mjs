// What the owner writes beside an item of the two queues: the reason of a decision, and "please change this" for one
// that still waits (docs/lessons.md, "The owner's notes"). Private like the queue itself: it never goes into the
// tracked outcome of a rejection.
import { shownDigest } from "./shown-state.mjs";

/** The longest note or reason, in characters. */
export const NOTE_MAX = 800;

/** The note without space around it, "" without one. A longer one is refused, never cut. */
export function ownerNote(text, what = "note") {
  const note = String(text ?? "").trim();
  if (note.length > NOTE_MAX) throw new Error(`The ${what} must be at most ${NOTE_MAX} characters; this one has ${note.length}.`);
  return note;
}

/** Who decided: "me" for a click of the owner, which only the dashboard's own route knows. Left out, nothing is recorded. */
export function takenBy(decidedBy) {
  if (decidedBy !== undefined && decidedBy !== "me") throw new Error('decidedBy must be "me" or left out');
  return decidedBy ? { decidedBy } : {};
}

/**
 * Store the owner's note with an item that waits, and the version it is about (`shown`). It decides nothing. A second
 * note replaces the first; the item's history has both. The same note for the same version again changes nothing.
 */
export function putChangesAsked(kind, item, text) {
  const note = ownerNote(text), shown = shownDigest(kind, item);
  if (!note) throw new Error("A note is required: what should change.");
  if (item.changesAsked?.note === note && item.changesAsked.shown === shown) return;
  const at = new Date().toISOString();
  item.changesAsked = { note, at, shown };
  (item.history ??= []).push({ event: "changes-asked", at, note });
}

/** Merge another item into this one with `change`: a note about it as it was stays one about what it is then. */
export function keepChangesAsked(kind, item, change) {
  const asked = changesAskedOf(kind, item);
  change();
  if (asked) item.changesAsked.shown = shownDigest(kind, item);
}

/** What the owner asked to change in the item as it is now; null once it is another version, which then reads as new. */
export function changesAskedOf(kind, item) {
  const c = item?.changesAsked;
  return c && typeof c.note === "string" && typeof c.at === "string" && c.shown === shownDigest(kind, item) ? { note: c.note, at: c.at } : null;
}
