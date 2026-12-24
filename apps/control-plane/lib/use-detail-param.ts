"use client";

// One history contract for a record opened over or beside its list (the
// Inspector): the record is ?<param>=<id> in the address, so a link, a reload
// and the browser's or the phone's Back all agree with what is on screen.
//
//   open(id)   from the list: a new history entry (push), so Back closes it.
//              From another open record: replace, so one Back still returns
//              to the list. Which of the two is read from the live address: a
//              replace while it names no record would take the list's own entry.
//              Where that record has steps of its own (a run of a job), the
//              first of them is replaced, or Back would lead into it once more.
//   close()    the ✕, Escape and the phone's Back (D17): when the entry before
//              this one is a page of this app, go back to it, so a task opened
//              from a mission closes onto the mission and a later Back does not
//              reopen what was just closed. An entry of this same page counts
//              only when it is this address without the record, so a filter
//              changed while the record was open stays. Otherwise (also a deep
//              link, a new tab, an entry from another site) replace the address
//              with this page without the record, so closing never leaves the app.
//              Either way the page is then read again: going back and rewriting
//              the address both drop a refresh still in flight (a delete or a
//              save just made), and going back shows what was rendered before.
//
// "The entry before" is read from the Navigation API (navigation.entries()),
// which lists this origin's entries only. A browser without it gets replace.
//
// { shallow: true } is for a page whose server render does not read the record
// (a roadmap, System, Sessions): the address is written with the
// browser's own pushState / replaceState, which Next keeps in step with
// useSearchParams, so opening fetches nothing. (It was once also the only way that
// worked at "/": the React inside Next lost a wake-up, so an answer that did arrive
// was not shown. patches/next-15.5.31.patch repairs that for every page; the spec of
// the Overview keeps it.)

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { refreshWhenBack, sameDashboard } from "@/components/page/use-refresh";

type Router = ReturnType<typeof useRouter>;
const NO_PARTS: readonly string[] = [];
/** `sameDocument`: false where going there loads the page anew. */
export type Entry = { url: string | null; key: string; sameDocument?: boolean };
export type NavigationLike = {
  currentEntry: { index: number; key: string } | null;
  entries(): Entry[];
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
};

const navigation = () => (window as unknown as { navigation?: NavigationLike }).navigation;

/** A comparable form of an address: the path and the sorted query. */
function key(u: URL): string {
  const q = new URLSearchParams(u.search);
  q.sort();
  return `${u.pathname}?${q.toString()}`;
}

/** `href` (absolute or relative to the page) without the record's parameter(s), as path and query. */
export function withoutParam(href: string, param: string | string[], base = "http://x/"): string {
  const u = new URL(href, base);
  for (const p of [param].flat()) u.searchParams.delete(p);
  const qs = u.searchParams.toString();
  return qs ? `${u.pathname}?${qs}` : u.pathname;
}

/**
 * What stands in the history before the open record.
 * `before`: the entry that closing the record goes back to, or null when the address is to be replaced instead: no
 * record in the address, or no earlier entry of this app (/api/ answers are not pages). An earlier entry of
 * this same page counts only when it is this address without the record: where anything else differs (a
 * filter changed while the record was open, another record, the record still open) Back would undo it.
 * Steps inside this record (the first name says which one it is), such as from a job to one of its runs, are passed over.
 * `first`: the first of those steps, if there are any before this one.
 */
function entriesBefore(param: string | string[], nav: NavigationLike | undefined, here: string): { first: Entry | null; before: Entry | null } {
  const names = [param].flat();
  const now = new URL(here);
  let first: Entry | null = null;
  if (!nav || !names.some((p) => now.searchParams.has(p))) return { first, before: null };
  const without = (u: URL) => key(new URL(withoutParam(u.href, param, u.href), u));
  const entries = nav.entries();
  for (let at = (nav.currentEntry?.index ?? -1) - 1; at >= 0; at--) {
    const entry = entries[at];
    if (!entry?.url) break;
    const prev = new URL(entry.url);
    if (prev.origin !== now.origin || prev.pathname.startsWith("/api/")) break;
    if (prev.pathname !== now.pathname || key(prev) === without(now)) return { first, before: entry };
    if (without(prev) !== without(now) || prev.searchParams.get(names[0]!) !== now.searchParams.get(names[0]!)) break;
    first = entry;
  }
  return { first, before: null };
}

/**
 * Read the page again, in a task of its own and only if the user is still there. Asked for in the same turn as
 * the history change, Next 15.5 loses it: its router is still applying that change (every action is async), and
 * when the change dropped a refresh in flight, the next one is queued behind the dropped one and never runs.
 * While the dashboard is away it isn't asked for: Next would load the whole page anew, and what was typed would be gone.
 * One that is dropped on its way, such as by a letter typed in the search, is asked for again.
 */
function readAgain(router: Router, stillThere: () => boolean) {
  setTimeout(async () => {
    if (stillThere() && (await sameDashboard()) && stillThere()) await refreshWhenBack(router);
  }, 0);
}

/** Close the record named by `param` (one name, or all that name it, as ?group=&state=): back to the page of this app it was opened from, else replace. */
export function closeDetail(router: Router, param: string | string[], { shallow = false }: { shallow?: boolean } = {}) {
  const here = window.location.href;
  const nav = navigation();
  const { before: back } = entriesBefore(param, nav, here);
  if (nav && back) {
    // To that entry by its key, not history.back(): a second ✕ or Escape before the first lands asks for the
    // same entry again, so two presses cannot walk one page further (out of the app).
    const going = nav.traverseTo(back.key);
    going.committed.catch(() => {});
    // Once there, also if the promise rejects.
    going.finished.catch(() => {}).then(() => readAgain(router, () => nav.currentEntry?.key === back.key));
    return;
  }
  const target = withoutParam(here, param, here);
  if (shallow) {
    window.history.replaceState(null, "", target);
    const at = window.location.href;
    readAgain(router, () => window.location.href === at);
  } else router.replace(target, { scroll: false }); // a navigation: it reads the page itself
}

/** `parts`: other names in the address that belong to the open record, such as its tab, or that name another kind of record in the same place. They go with it. */
export function useDetailParam(param: string, { shallow = false, parts = NO_PARTS }: { shallow?: boolean; parts?: readonly string[] } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const value = params.get(param);
  // The record last asked for and not yet rendered: the next call compares with it, so Down then Up before the
  // first move lands goes back to the first row instead of doing nothing.
  const asked = useRef<string | null>(null);
  /** Counts what was opened and closed: a move that goes back first writes its address only while it is the last one. */
  const moves = useRef(0);
  // Any other change of the address drops a move still in flight (typing in the search of the Tasks board on a slow
  // load), and then the same row must open on the next click.
  const query = params.toString();
  useEffect(() => {
    asked.current = null;
  }, [value, query]);

  const open = useCallback(
    (id: string) => {
      if (id === (asked.current ?? value)) return;
      asked.current = id;
      // This page's address with the record set, the other query kept.
      const next = new URLSearchParams(params.toString());
      for (const part of parts) next.delete(part);
      next.set(param, id);
      const href = `${pathname}?${next.toString()}`;
      // The live address, not `value`: useSearchParams lags behind it (a second key press before the first lands).
      // Also where only one of `parts` stands there: another kind of record is open in the same place.
      const here = new URL(window.location.href).searchParams, held = [param, ...parts].some((name) => here.has(name));
      const mine = ++moves.current;
      if (shallow) {
        const write = () => window.history[held ? "replaceState" : "pushState"](null, "", href);
        const nav = navigation();
        const first = held ? entriesBefore([param, ...parts], nav, window.location.href).first : null;
        // Nobody would be left to write the address after a load.
        if (!nav || !first || first.sameDocument === false) return write();
        const places = [first.key, nav.currentEntry?.key];
        const going = nav.traverseTo(first.key);
        going.committed.catch(() => {});
        // Once there, also if the promise rejects, and only if nobody has gone on: to another record, out of this one or to another page.
        going.finished.catch(() => {}).then(() => { if (moves.current === mine && places.includes(nav.currentEntry?.key)) write(); });
      } else if (held) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    },
    [param, params, parts, pathname, router, shallow, value],
  );

  const close = useCallback(() => {
    asked.current = null;
    moves.current++;
    closeDetail(router, [param, ...parts], { shallow });
  }, [router, param, parts, shallow]);

  return { value, open, close };
}
