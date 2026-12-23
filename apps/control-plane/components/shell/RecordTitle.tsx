"use client";
// Keeps the tab title true on a page that opens its records by shallow routing (Today, Tasks, Missions,
// Sessions): the address changes through the browser's own pushState/replaceState, so Next does not re-run
// the page's metadata. The title is made from the live address by the same function the server used
// (lib/page-titles.ts), so opening a record names it and closing it drops the name. A list that has read the open
// record says what it is called (useRecordName); until then, and without a list, the id stands there.
import { useEffect, useSyncExternalStore } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { fullTitle, titleQueryOf, type NamedRecord } from "@/lib/page-titles";

let named: NamedRecord | null = null;
const listeners = new Set<() => void>();
const listen = (on: () => void) => {
  listeners.add(on);
  return () => { listeners.delete(on); };
};
const say = (next: NamedRecord | null) => {
  named = next;
  for (const on of listeners) on();
};

/** For a list: what its open record is called in the browser's tab. */
export function useRecordName(id: string | null | undefined, title: unknown) {
  const known = id && typeof title === "string" ? title : "";
  useEffect(() => {
    if (!id || !known) return;
    say({ id, title: known });
    return () => say(null);
  }, [id, known]);
}

export function RecordTitle() {
  const name = useSyncExternalStore(listen, () => named, () => null);
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const title = fullTitle(path, titleQueryOf(params), name);
    if (document.title !== title) document.title = title;
  }, [path, params, name]);
  return null;
}
