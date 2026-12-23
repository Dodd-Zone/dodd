// What is typed in the editor of a captured note and not saved yet, kept in this browser under the note's name. It outlives the form it was
// typed in: another width, another page, a reload, a dashboard that was closed. It goes when it is saved or discarded.

import type { InboxNoteDoc } from "@/lib/api-client";

export interface Property {
  key: string;
  value: string;
}

export interface NoteDraft {
  /** The note as it was read. */
  doc: InboxNoteDoc;
  name: string;
  title: string;
  body: string;
  props: Property[];
  /** `props` as they were read. */
  read: Property[];
  newKey: string;
  newValue: string;
  /** What changed on the disk where something was typed, too. It is written over only when the owner says so. */
  newer?: { label: string; value: string }[];
}
type Typed = Pick<NoteDraft, "name" | "title" | "body" | "props">;

/** Properties set when the note is captured: shown, not edited. */
export const FIXED: ReadonlySet<string> = new Set(["title", "type", "captured"]);

export function valueText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString();
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** The form of a note in which nothing is typed yet. */
export function formOf(doc: InboxNoteDoc): NoteDraft {
  const props = Object.entries(doc.fields).filter(([key]) => !FIXED.has(key)).map(([key, v]) => ({ key, value: valueText(v) }));
  return { doc, name: doc.name, title: doc.title, body: doc.body, props, read: props, newKey: "", newValue: "" };
}

/**
 * What is typed, on top of the note as it is now (`doc`). `since` is the form the typing went on from: what differs from it was typed and
 * stays, the rest is that of `doc`. Where both changed, the typed text stands in the form and `newer` holds the other.
 */
export function onto(draft: NoteDraft, doc: InboxNoteDoc, since: Typed): NoteDraft {
  const now = formOf(doc);
  const newer: { label: string; value: string }[] = [];
  const pick = <T extends string | undefined>(label: string, typed: T, before: T, other: T): T => {
    if (typed === before) return other;
    if (other !== typed && (other !== before || draft.newer?.some((n) => n.label === label))) newer.push({ label, value: other ?? "(removed)" });
    return typed;
  };
  const value = (props: Property[], key: string) => props.find((p) => p.key === key)?.value;
  const keys = new Set([...now.props, ...draft.props, ...since.props].map((p) => p.key));
  const next: NoteDraft = {
    ...draft, doc, read: now.read,
    name: pick("File name", draft.name, since.name, now.name),
    title: pick("Title", draft.title, since.title, now.title),
    body: pick("Content", draft.body, since.body, now.body),
    props: [...keys].map((key) => ({ key, value: pick(key, value(draft.props, key), value(since.props, key), value(now.props, key)) })).filter((p): p is Property => p.value !== undefined),
  };
  delete next.newer;
  return newer.length ? { ...next, newer } : next;
}

/** The two forms hold the same text. */
export const sameText = (a: NoteDraft, b: NoteDraft): boolean =>
  (["name", "title", "body", "newKey", "newValue"] as const).every((part) => a[part] === b[part]) && JSON.stringify(a.props) === JSON.stringify(b.props);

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
