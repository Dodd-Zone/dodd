"use client";
// Keeps the tab title true on a page that opens its records by shallow routing (Tasks, Missions,
// Sessions): the address changes through the browser's own pushState/replaceState, so Next does not re-run
// the page's metadata. The title is made from the live address by the same function the server used
// (lib/page-titles.ts), so opening a record names it and closing it drops the name. A list that has read the open
// record, or its panel, says what it is called (useRecordName); until then, and without a list, the id stands there. Next writes the server's
// title, made from the address alone, late on a first load and again with each new reading of the page: ours is put back then.
import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { liveTitle, titleQueryOf, type NamedRecord } from "@/lib/page-titles";
import { holdTitle } from "./hold-title";

const names = new Set<NamedRecord>();
const NONE: readonly NamedRecord[] = [];
let named = NONE;
const listeners = new Set<() => void>();
const listen = (on: () => void) => {
  listeners.add(on);
  return () => { listeners.delete(on); };
};
const tell = () => {
  named = [...names];
  for (const on of listeners) on();
};

/** What the open record is called in the browser's tab. The list and the panel may both say it: when a decided item leaves the list, its panel still does. */
export function useRecordName(id: string | null | undefined, title: unknown) {
  const known = id && typeof title === "string" ? title : "";
  useEffect(() => {
    if (!id || !known) return;
    const mine = { id, title: known };
    names.add(mine);
    tell();
    return () => {
      names.delete(mine);
      tell();
    };
  }, [id, known]);
}

/** `own`: the id of the record that the page is about, on a page of its own. Its title came with the page and stays until the record is read. */
export function RecordTitle({ own }: { own?: string }) {
  const name = useSyncExternalStore(listen, () => named, () => NONE);
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const title = liveTitle(path, titleQueryOf(params), name, own);
    if (title === null) return;
    const end = holdTitle(title);
    return () => end();
  }, [path, params, name, own]);
  return null;
}
