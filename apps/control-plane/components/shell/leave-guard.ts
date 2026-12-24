"use client";

// Asks before typed text is lost: a link, Back, another record, a key that changes the page, and closing the window.
// A form says what is not saved with useLeaveGuard(); whoever navigates in code does it through leave(). Links and Back are seen here.
// Browser tests: e2e/specs/31-page-kit-record.spec.mjs.

import { useContext, useEffect } from "react";
import { RecordContext } from "@/components/page/record-context";
import { askDiscard } from "@/components/shell/AppDialog";
import type { NavigationLike } from "@/lib/use-detail-param";
import { named } from "@/lib/pages/words";
import { guards, holding, kept, type Guard } from "./not-saved";

interface NavigateEventLike extends Event {
  navigationType: string;
  destination: { url: string; key: string };
}
/** After a yes the way is free: going back takes a moment, and comes by here again. */
const FREE_MS = 3000;

let asking = false;
const navigation = () => (window as unknown as { navigation?: NavigationLike & EventTarget }).navigation;

/** "schedule, note of “Weekly review”": each record once, with everything of it that is not saved. */
function unsaved(held: readonly Guard[]): string {
  return [...new Set(held.map((g) => g.of))].map((of) => held.filter((g) => g.of === of).map((g) => g.what).join(", ") + (of ? ` of ${named(of)}` : "")).join(", ");
}

/** Does `go`, but asks first while something typed would be lost. `to`: where it leads, if it is an address. */
export function leave(go: () => void, to?: URL): void {
  const held = holding(to);
  if (!held.length) return go();
  if (asking) return;
  asking = true;
  void askDiscard(`Not saved: ${unsaved(held)}.`, { title: "Leave without saving?", confirmLabel: "Discard changes" }).then((yes) => {
    asking = false;
    if (!yes) return;
    for (const g of held) g.freeUntil = performance.now() + FREE_MS;
    setTimeout(go); // once the dialog is gone, and has given the focus back
  });
}

function onClick(e: MouseEvent) {
  const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
  const to = new URL(a.href);
  // Another site is left like a closed window: the browser asks.
  if (to.origin !== window.location.origin || !holding(to).length) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  leave(() => a.click(), to);
}

/** Back and Forward, of the browser and of the phone. The browser lets this through where nobody has touched the page. */
function onNavigate(event: Event) {
  const e = event as NavigateEventLike;
  if (e.navigationType !== "traverse" || !e.cancelable) return;
  const to = new URL(e.destination.url);
  if (!holding(to).length) return;
  e.preventDefault();
  leave(() => {
    const going = navigation()!.traverseTo(e.destination.key);
    going.committed.catch(() => {});
    going.finished.catch(() => {});
  }, to);
}

function onUnload(e: BeforeUnloadEvent) {
  if (holding().length) e.preventDefault();
}

/** While `typed`, a text stands in the page that its record keeps (useTyped): leaving asks nothing, but no other build is loaded under somebody's hands. */
export function useKeptText(typed: boolean) {
  useEffect(() => {
    if (!typed) return;
    let form = {};
    kept.add(form);
    // Whoever writes on begins anew, for a page that was asked for before (page-asks.ts).
    const more = () => { kept.delete(form); kept.add(form = {}); };
    window.addEventListener("input", more, true);
    return () => { window.removeEventListener("input", more, true); kept.delete(form); };
  }, [typed]);
}

/** While `what` names something that is not saved ("name, notes"), leaving asks, with the title of the record around it. `param`: what in the address says which record it is, if it stands beside a list or in a tab. `text`: another one with each change of what is typed: a yes to "Discard changes" is only for what stood there then. */
export function useLeaveGuard(what: string | null, param: string | readonly string[] | undefined, text: string | number) {
  const names = [param ?? []].flat().join("&"), title = useContext(RecordContext)?.title;
  useEffect(() => {
    if (!what) return;
    const from = new URL(window.location.href);
    const guard: Guard = { what, of: title, freeUntil: 0, stays: (to) => to.pathname === from.pathname && names.split("&").every((name) => to.searchParams.get(name) === from.searchParams.get(name)) };
    guards.add(guard);
    // On the window, so that it comes before the shell's own look at the same click. Adding the same function twice adds it once.
    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    navigation()?.addEventListener("navigate", onNavigate);
    return () => {
      guards.delete(guard);
      if (guards.size) return;
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
      navigation()?.removeEventListener("navigate", onNavigate);
    };
  }, [what, title, names, text]);
}
