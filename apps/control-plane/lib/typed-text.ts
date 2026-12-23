"use client";

// What is typed and not sent yet, kept in this browser under a name. It outlives the form it was typed in: another record, Back, closing,
// another page, a reload. It goes when it is sent or thrown away. The notes of a task and of the Inbox are kept by task-draft.ts and
// note-draft.ts, as they are compared with a file.

import { useCallback, useMemo, useSyncExternalStore } from "react";

const keyOf = (name: string) => `dodd.typed:${name}`;
/** What the browser's storage would not take: it holds until the page is loaded again. */
const refused = new Map<string, string>();
const forms = new Set<() => void>();

function kept(name: string): string | null {
  const held = refused.get(name);
  if (held !== undefined) return held;
  try {
    return localStorage.getItem(keyOf(name));
  } catch {
    return null; // no storage
  }
}

function keep(name: string, text: string | null) {
  refused.delete(name);
  try {
    if (text === null) localStorage.removeItem(keyOf(name));
    else localStorage.setItem(keyOf(name), text);
  } catch {
    if (text !== null) refused.set(name, text);
  }
  for (const drawn of forms) drawn();
}

/** A field that starts as null takes text. */
const fits = (value: unknown, nothing: unknown) => typeof value === typeof (nothing ?? "");

/** What is kept, as far as it fits the form: another version of the app can have kept other fields. */
export function read<T>(text: string | null, nothing: T): T {
  let value: unknown = null;
  try {
    value = JSON.parse(text ?? "null");
  } catch {
    // not ours
  }
  if (typeof nothing !== "object" || nothing === null) return fits(value, nothing) ? (value as T) : nothing;
  const fields = Object(value) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(nothing).map(([name, none]) => [name, fits(fields[name], none) ? fields[name] : none])) as T;
}

/** For the setter, once `typed` is sent: the form is empty again, unless something else was typed since. */
export const afterSending = <T>(typed: T, nothing: T) => (now: T) => (JSON.stringify(now) === JSON.stringify(typed) ? nothing : now);

/** Forgets every text whose name begins with `prefix`, but for the ones that stay; `stays` gets the rest of the name. */
export function forgetTyped(prefix: string, stays: (rest: string) => boolean): void {
  const names = new Set(refused.keys()), own = keyOf("");
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (key.startsWith(own)) names.add(key.slice(own.length));
    }
  } catch { /* no storage */ }
  for (const name of names) if (name.startsWith(prefix) && !stays(name.slice(prefix.length))) keep(name, null);
}

function subscribe(drawn: () => void) {
  forms.add(drawn);
  window.addEventListener("storage", drawn); // the same form in another tab
  return () => {
    forms.delete(drawn);
    window.removeEventListener("storage", drawn);
  };
}

/** As useState, for text that must not be lost. `nothing`: the form in which nothing is typed yet; then nothing is kept. */
export function useTyped<T>(name: string, nothing: T): [T, (next: T | ((now: T) => T)) => void] {
  const text = useSyncExternalStore(subscribe, () => kept(name), () => null);
  const empty = JSON.stringify(nothing);
  const value = useMemo(() => read(text, JSON.parse(empty) as T), [text, empty]);
  const set = useCallback((next: T | ((now: T) => T)) => {
    // From what is kept, not from what is drawn: an answer can come after the form was left.
    const now = typeof next === "function" ? (next as (now: T) => T)(read(kept(name), JSON.parse(empty) as T)) : next;
    const typed = JSON.stringify(now);
    keep(name, typed === empty ? null : typed);
  }, [name, empty]);
  return [value, set];
}
