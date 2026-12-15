"use client";

// One history contract for a record opened over or beside its list (the
// Inspector): the record is ?<param>=<id> in the address, so a link, a reload
// and the browser's or the phone's Back all agree with what is on screen.
//
//   open(id)   from the list: a new history entry (push), so Back closes it.
//              From another open record: replace, so one Back still returns
//              to the list.
//   close()    the ✕ and Escape: when the entry before this one is this page
//              without the record (it was opened from the list, by open() or
//              a link), go back to it, so a later Back does not reopen what
//              was just closed. Otherwise (a deep link, a new tab) replace.
//
// "The entry before" is read from the Navigation API (navigation.entries());
// a browser without it gets replace, which is what every page did before.
//
// { shallow: true } is for a page whose server render does not read the record
// (Today, a roadmap, System, Sessions): the address is written with the
// browser's own pushState / replaceState, which Next keeps in step with
// useSearchParams, so nothing is fetched. It is also the only way that works on
// Today: a router.push from "/" to "/?task=" is fetched but never committed.

import { useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

type Router = ReturnType<typeof useRouter>;
type NavigationLike = { currentEntry: { index: number } | null; entries(): { url: string | null }[] };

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

/** True when the history entry before the current one is `target`: Back lands exactly there. */
export function previousEntryIs(target: string, nav: NavigationLike | undefined, here: string): boolean {
  const i = nav?.currentEntry?.index ?? -1;
  if (!nav || i < 1) return false;
  const prev = nav.entries()[i - 1]?.url;
  if (!prev) return false;
  const a = new URL(prev);
  const b = new URL(target, here);
  return a.origin === b.origin && key(a) === key(b);
}

/** Close the record named by `param` (one name, or all that name it, as ?group=&state=): Back when it was opened from the list, else replace. */
export function closeDetail(router: Router, param: string | string[], { shallow = false }: { shallow?: boolean } = {}) {
  const here = window.location.href;
  const target = withoutParam(here, param, here);
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  if (previousEntryIs(target, nav, here)) window.history.back();
  else if (shallow) window.history.replaceState(null, "", target);
  else router.replace(target, { scroll: false });
}

export function useDetailParam(param: string, { shallow = false }: { shallow?: boolean } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const value = params.get(param);

  const open = useCallback(
    (id: string) => {
      if (id === value) return;
      // This page's address with the record set, the other query kept.
      const next = new URLSearchParams(params.toString());
      next.set(param, id);
      const href = `${pathname}?${next.toString()}`;
      if (shallow) window.history[value ? "replaceState" : "pushState"](null, "", href);
      else if (value) router.replace(href, { scroll: false });
      else router.push(href, { scroll: false });
    },
    [param, params, pathname, router, shallow, value],
  );

  const close = useCallback(() => closeDetail(router, param, { shallow }), [router, param, shallow]);

  return { value, open, close };
}
