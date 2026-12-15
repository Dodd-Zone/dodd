"use client";

// The ideas a Proposals card can be merged into, sent to the page once instead
// of once per card (137 ideas made each card carry the other 136), and the
// search field that picks one: type a few words of the other idea's title.

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Combobox } from "@/components/primitives/Combobox";

export interface MergeTarget {
  cid: string;
  title: string;
}

const Targets = createContext<MergeTarget[]>([]);

export function MergeTargetsProvider({ targets, children }: { targets: MergeTarget[]; children: ReactNode }) {
  return <Targets.Provider value={targets}>{children}</Targets.Provider>;
}

/** A search field over the other ideas; `onPick` gets the chosen idea's cid, or "" while none matches. */
export function MergePicker({ self, disabled, onPick }: { self: string; disabled?: boolean; onPick: (cid: string) => void }) {
  const all = useContext(Targets);
  const [text, setText] = useState("");
  // Titles can repeat; the label carries the end of the cid to tell them apart.
  const options = useMemo(() => {
    const titles = new Map<string, number>();
    for (const t of all) titles.set(t.title, (titles.get(t.title) ?? 0) + 1);
    return all
      .filter((t) => t.cid !== self)
      .map((t) => ({ cid: t.cid, value: (titles.get(t.title) ?? 0) > 1 ? `${t.title.slice(0, 90)} [${t.cid.slice(-6)}]` : t.title.slice(0, 90) }));
  }, [all, self]);
  return (
    <Combobox
      className="ll-merge-input"
      value={text}
      disabled={disabled}
      aria-label="Merge into another idea: type part of its title"
      placeholder="Same idea as… (type to find)"
      options={options}
      onChange={(v) => {
        setText(v);
        onPick(options.find((o) => o.value === v)?.cid ?? "");
      }}
    />
  );
}
