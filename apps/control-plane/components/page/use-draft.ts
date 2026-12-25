"use client";

import { useContext, useEffect, useMemo, useState } from "react";
import type { SaveBarProps } from "@dodd/ui";
import { useKeptText, useLeaveGuard } from "@/components/shell/leave-guard";
import { forgetTyped, typedNames, useTyped } from "@/lib/typed-text";
import { RecordContext, useChange } from "./record-context";

/** What was typed into a field, and what stood there when that began. `over`: what a save would now replace, and the owner has seen it. */
interface Typed {
  now: string;
  from: string;
  over?: string;
}
type Fields = Record<string, Typed>;

/** Fields as text and back. What doesn't have the form of a draft is none. */
function fieldsOf(text: string): Fields {
  try {
    return Object.fromEntries(Object.entries(Object(JSON.parse(text)) as Fields).filter(([, f]) => typeof f?.now === "string" && typeof f.from === "string" && ["undefined", "string"].includes(typeof f.over)));
  } catch {
    return {};
  }
}

const nameOf = (keep: string) => `draft:${keep}`;
/** For a record that is gone: what was typed for it and not saved goes too. */
export const forgetDraft = (keep: string) => forgetTyped(nameOf(keep));
/** Read from the browser itself: while a page from the server comes alive, its form shows no draft yet. */
export const hasDraft = (keep: string) => typedNames(nameOf(keep)).includes("");

/** The fields somebody typed into: in this form, or with a name in this browser, where they outlive it. */
function useFields(keep: string | undefined): [Fields, (next: (now: Fields) => Fields) => void] {
  const here = useState<Fields>({});
  const [text, setText] = useTyped(nameOf(keep ?? ""), "");
  const kept = useMemo(() => fieldsOf(text), [text]);
  if (keep === undefined) return here;
  return [kept, (next) => setText((now) => { const to = next(fieldsOf(now)); return Object.keys(to).length ? JSON.stringify(to) : ""; })];
}

const SAVED_MS = 4000;
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

/**
 * The fields of a form with one Save: `stored` is what was read, `names` what each field is called in the bar. What is typed stays through every
 * reading and every failure; a field nobody has touched shows the new state. Leaving with something unsaved asks first.
 * `bar` goes into <DraftBar>. `save` gets only the fields that changed, and in `from` what stood in them when that began: the page passes
 * it on, so that the server refuses to replace something newer that nobody here has seen. Where what is stored then isn't what was sent (a
 * picture becomes a path, a text loses its last line break), it answers with that: else the owner's own save looks like somebody else's change.
 * `keep`: a name of this record's own, for what is long to type: it then stays in this browser until it is saved or discarded, also after
 * closing and a reload, and leaving asks nothing.
 * `at`: what in the address says where the form stands, on a page without a record: its "tab".
 * `say`: how a field shows a value that is no text of its own, "Archived" for `archived`; the bar says the same.
 */
export function useDraft<F extends Record<string, string>>(stored: F, names: Record<keyof F & string, string>, save: (changed: Partial<F>, from: Partial<F>) => Promise<Partial<F> | void>, { keep, at, say = (_, text) => text }: { keep?: string; at?: string | readonly string[]; say?: (name: keyof F & string, text: string) => string } = {}) {
  const { change, busy, error, forget } = useChange();
  const param = useContext(RecordContext)?.param ?? at;
  const [typed, setTyped] = useFields(keep);
  const [saved, setSaved] = useState(false);
  const changed = Object.keys(typed).filter((name) => name in stored && typed[name]!.now !== stored[name]);
  const moved = changed.filter((name) => typed[name]!.from !== stored[name]);
  const over = changed.filter((name) => typed[name]!.over !== undefined);
  const words = (fields: string[]) => fields.map((name) => names[name]).join(", ");
  const quoted = (name: string, text: string) => `“${short(say(name, text))}”`;
  /** Also while something else is asked about: Save will replace these, too. */
  const replaces = over.filter((name) => !moved.includes(name)).map((name) => `Saving replaces the ${names[name]} ${quoted(name, typed[name]!.over!)}`);
  useLeaveGuard(changed.length && keep === undefined ? words(changed) : null, param, JSON.stringify(changed.map((name) => typed[name]!.now)));
  useKeptText(changed.length > 0 && keep !== undefined);

  // Somebody else may have stored the very words that are typed here. Then nothing is unsaved, and a later change is no conflict with a draft
  // that nobody sees. Only when something was read: another tab that is behind would else take the words from under the owner's hands.
  const read = JSON.stringify(stored);
  useEffect(() => {
    const there = JSON.parse(read) as Record<string, string>;
    setTyped((now) => (Object.entries(now).some(([name, field]) => field.now === there[name]) ? Object.fromEntries(Object.entries(now).filter(([name, field]) => field.now !== there[name])) : now));
  }, [read, keep]); // eslint-disable-line react-hooks/exhaustive-deps -- setTyped belongs to `keep`

  useEffect(() => {
    if (!saved) return;
    const soon = setTimeout(() => setSaved(false), SAVED_MS);
    return () => clearTimeout(soon);
  }, [saved]);

  const onSave = async () => {
    if (!changed.length || moved.length || busy) return;
    const [sent, from] = (["now", "from"] as const).map((key) => Object.fromEntries(changed.map((name) => [name, typed[name]![key]]))) as [Record<string, string>, Record<string, string>];
    let kept: Partial<F> | void;
    if (!(await change(async () => { kept = await save(sent as Partial<F>, from as Partial<F>); }))) return;
    // What was typed in the meantime is not saved yet. A field that was not sent keeps what its owner has seen in it.
    setTyped((now) => Object.fromEntries(Object.entries(now).filter(([name, field]) => field.now !== sent[name]).map(([name, field]) => [name, name in sent ? { now: field.now, from: kept?.[name] ?? sent[name]! } : field])));
    setSaved(true);
  };
  // "Saved" is about what was saved before: it is not the answer to a Discard.
  const discard = () => { forget(); setSaved(false); setTyped(() => ({})); };
  const bar: SaveBarProps = {
    state: busy ? "saving" : moved.length ? "conflict" : changed.length ? (error ? "error" : "dirty") : saved ? "saved" : "clean",
    change: moved.length
      ? [...moved.map((name) => `The ${names[name]} is now ${quoted(name, stored[name]!)}`), ...replaces].join(". ")
      : over.length
        ? replaces.join(". ")
        : `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}: ${words(changed)}`,
    warns: !moved.length && over.length > 0,
    message: !moved.length && error ? `Could not save: ${error}` : undefined,
    onSave: () => void onSave(),
    // In a conflict only what is asked about: what is typed in the other fields is no part of the question.
    onDiscard: moved.length ? () => { forget(); setSaved(false); setTyped((now) => Object.fromEntries(Object.entries(now).filter(([name]) => !moved.includes(name)))); } : discard,
    // The bar has named what stands there now; from here on a save is meant to replace it.
    onKeep: () => { forget(); setTyped((now) => Object.fromEntries(Object.entries(now).map(([name, field]) => [name, moved.includes(name) ? { now: field.now, from: stored[name]!, over: stored[name]! } : field]))); },
  };
  return {
    values: { ...stored, ...Object.fromEntries(changed.map((name) => [name, typed[name]!.now])) } as F,
    /** `from`: what stood in the field when it was typed, for a text from an earlier form. */
    set: (name: keyof F & string, now: string, from: string = stored[name]!) => {
      if (error) forget();
      setSaved(false);
      setTyped(({ [name]: was, ...rest }) => (now === stored[name] ? rest : { ...rest, [name]: { ...(was && was.now !== stored[name] ? was : { from }), now } }));
    },
    save: () => void onSave(),
    /** All that is typed goes, also what is no part of a conflict. */
    discard,
    /** Something is typed and not saved. */
    dirty: changed.length > 0,
    /** The fields that were changed elsewhere since. */
    moved: moved as (keyof F & string)[],
    /** Those, and the ones where the owner keeps theirs but has not saved it yet: the form shows what is stored until then (<SavedNow>). */
    theirs: [...new Set([...moved, ...over])] as (keyof F & string)[],
    bar,
  };
}
