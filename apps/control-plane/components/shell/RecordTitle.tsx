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
    // Compared with what the browser made of our own words, not with the words: it drops spaces, for one, and an answer to that would never end.
    // null until our first write: a document can be without a title just now, and "" would read as ours already.
    let wrote: string | null = null;
    const put = () => {
      if (document.title === wrote) return;
      document.title = title;
      wrote = document.title;
    };
    put();
    // On the way to another page the title is that page's.
    const at = () => window.location.pathname + window.location.search;
    const here = at();
    // Not only <head> is watched: when the server's title comes after the page's frame, Next streams it into <body>.
    const inTitle = (node: Node) => node.nodeName === "TITLE" || node.parentNode?.nodeName === "TITLE";
    const holdsTitle = (node: Node) => node.nodeName === "TITLE" || (node instanceof Element && node.querySelector("title") !== null);
    const written = new MutationObserver((records) => {
      if (at() === here && records.some((r) => inTitle(r.target) || [...r.addedNodes, ...r.removedNodes].some(holdsTitle))) put();
    });
    written.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    return () => written.disconnect();
  }, [path, params, name, own]);
  return null;
}
