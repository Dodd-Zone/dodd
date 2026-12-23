"use client";

import { useContext, useEffect, useState } from "react";
import type { SaveBarProps } from "@dodd/ui";
import { useLeaveGuard } from "@/components/shell/leave-guard";
import { RecordContext, useChange } from "./record-context";

/** What was typed into a field, and what stood there when that began. `over`: what a save would now replace, and the owner has seen it. */
interface Typed {
  now: string;
  from: string;
  over?: string;
}
const SAVED_MS = 4000;
const short = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);

/**
 * The fields of a form with one Save: `stored` is what was read, `names` what each field is called in the bar. What is typed stays through every
 * reading and every failure; a field nobody has touched shows the new state. Leaving with something unsaved asks first.
 * `bar` goes into <DraftBar>. `save` gets only the fields that changed, and in `from` what stood in them when that began: the page passes
 * it on, so that the server refuses to replace something newer that nobody here has seen. It may answer with what is stored now, where that isn't
 * what was sent (a picture becomes a path).
 * `at`: what in the address says where the form stands, on a page without a record: its "tab".
 */
export function useDraft<F extends Record<string, string>>(stored: F, names: Record<keyof F & string, string>, save: (changed: Partial<F>, from: Partial<F>) => Promise<Partial<F> | void>, at?: string) {
  const { change, busy, error, forget } = useChange();
  const param = useContext(RecordContext)?.param ?? at;
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [saved, setSaved] = useState(false);
  const changed = Object.keys(typed).filter((name) => typed[name]!.now !== stored[name]);
  const moved = changed.filter((name) => typed[name]!.from !== stored[name]);
  const over = changed.filter((name) => typed[name]!.over !== undefined);
  const words = (fields: string[]) => fields.map((name) => names[name]).join(", ");
  useLeaveGuard(changed.length ? words(changed) : null, param);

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
    // What was typed in the meantime is not saved yet.
    setTyped((now) => Object.fromEntries(Object.entries(now).filter(([name, field]) => field.now !== sent[name]).map(([name, field]) => [name, { now: field.now, from: kept?.[name] ?? sent[name] ?? field.from }])));
    setSaved(true);
  };
  const bar: SaveBarProps = {
    state: busy ? "saving" : moved.length ? "conflict" : changed.length ? (error ? "error" : "dirty") : saved ? "saved" : "clean",
    change: moved.length
      ? moved.map((name) => `The ${names[name]} is now “${short(stored[name]!)}”`).join(". ")
      : over.length
        ? over.map((name) => `Saving replaces the ${names[name]} “${short(typed[name]!.over!)}”`).join(". ")
        : `${changed.length} unsaved ${changed.length === 1 ? "change" : "changes"}: ${words(changed)}`,
    warns: !moved.length && over.length > 0,
    message: !moved.length && error ? `Could not save: ${error}` : undefined,
    onSave: () => void onSave(),
    onDiscard: () => { forget(); setTyped({}); },
    // The bar has named what stands there now; from here on a save is meant to replace it.
    onReview: () => { forget(); setTyped(Object.fromEntries(Object.entries(typed).map(([name, field]) => [name, moved.includes(name) ? { now: field.now, from: stored[name]!, over: stored[name]! } : field]))); },
  };
  return {
    values: { ...stored, ...Object.fromEntries(changed.map((name) => [name, typed[name]!.now])) } as F,
    set: (name: keyof F & string, now: string) => {
      if (error) forget();
      setSaved(false);
      setTyped((was) => ({ ...was, [name]: { ...(was[name] && was[name].now !== stored[name] ? was[name] : { from: stored[name]! }), now } }));
    },
    save: () => void onSave(),
    bar,
  };
}
