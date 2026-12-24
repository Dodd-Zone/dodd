"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { isTypingTarget, singleKeyAllowed } from "@/lib/shortcuts";

const LINK = "a[data-part='title']";
/** Where the record stands beside its list, and not over it. As in app/styles/dodd-page.css. */
export const BESIDE = "(min-width: 1241px)";
const PANEL = ".dodd-page > [data-part='panel']";
/** One record in the list: a row, or a card of a board. */
export const RECORD = ":is(.dodd-row, .dodd-board [data-part='card'])";
/** The id of a board's card: where the cards stand is the board's own, so `ids` doesn't know them. */
const cardOf = (link: Element | undefined) => link?.closest<HTMLElement>("[data-card]")?.dataset.card;

export interface OpenRecord<R> {
  /** Its id, while one is open. */
  id: string | null | undefined;
  of: (row: R) => string;
  open: (id: string) => void;
}

/**
 * The open record in its list. It is scrolled into view once, when it opens, and ↑/↓ (from a row, or from the title of its record, where Enter
 * leads) and j/k (from anywhere but a field, where the owner has them on) go to the row before or after. Beside the list the record moves
 * along; without one, and in a list whose rows lead to pages of their own (no `record`), only the focus moves. Where the open row has left the
 * list by itself, such as a task that was set to Done under "Open", j and k go on from where it stood.
 * `ids`: the records of the drawn rows, in their order; none for a board. `shows`: what the search and the filters ask for, and what the rows answer to.
 * `movedTo`: the row that took the focus of one that went away (useListFocus): nobody has stepped to it. Returns `stay()`: a filter
 * or the search changes by hand, and from then on the place in the list is the reader's, also when the open record's row goes and comes back.
 */
export function useListSteps(list: RefObject<HTMLElement | null>, record: OpenRecord<never> | undefined, ids: readonly string[], shows: string, movedTo?: RefObject<Element | null>) {
  const id = record?.id ?? null;
  const at = id === null ? -1 : ids.indexOf(id);
  const drawn = at >= 0;
  const all = () => Array.from(list.current?.querySelectorAll<HTMLElement>(LINK) ?? []);

  /** The row that was pressed or stepped to: one record can stand in several, such as a task behind two steps of a roadmap. */
  const own = useRef<HTMLElement>(null);
  const place = () => {
    const mine = own.current ? all().indexOf(own.current) : -1;
    if (mine >= 0 && id !== null && ids[mine] === id) return mine;
    return drawn || id === null ? at : all().findIndex((link) => cardOf(link) === id);
  };

  /** Where the open row stood last, and in which list: among the rows that another search finds, that place says nothing. */
  const stood = useRef<{ id: string; at: number; shows: string }>(null);
  useLayoutEffect(() => {
    const now = place();
    if (id === null) stood.current = null;
    else if (now >= 0) stood.current = { id, at: now, shows };
  });

  const seen = useRef({ id, done: false });
  useLayoutEffect(() => {
    if (seen.current.id !== id) seen.current = { id, done: false };
    if (!drawn || seen.current.done) return;
    seen.current.done = true;
    all()[place()]?.closest(RECORD)?.scrollIntoView({ block: "nearest" });
  }, [id, drawn]); // eslint-disable-line react-hooks/exhaustive-deps -- when it opens, not when the rows around it change

  // The panel of the record before gives the focus back a moment after it is gone (lib/use-modal-focus.ts), so the row that was stepped
  // to takes it after that, unless another step came first or the focus has gone on, such as with Enter into the record. A dialog that has
  // opened by then, such as the question about typed text, keeps the focus: Enter is meant for it. It gives the focus back when it closes.
  const stepped = useRef<string>(null);
  useEffect(() => {
    if (stepped.current !== id) return;
    const row = all()[place()];
    if (!row) return;
    setTimeout(() => {
      if (stepped.current !== id) return;
      stepped.current = null;
      const here = document.activeElement;
      if (!dialogOpen() && (!here || here === document.body || list.current?.contains(here))) row?.focus({ preventScroll: true });
    }, 0);
  }, [id, drawn]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each step

  const press = (e: KeyboardEvent) => {
    if (e.defaultPrevented || dialogOpen()) return;
    const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    if (!arrow && e.key !== "j" && e.key !== "k") return;
    const here = document.activeElement;
    const inList = Boolean(here && list.current?.contains(here));
    if (!inList && here?.closest("[data-part='rows']")) return; // another list on this page
    // The record of another list, which has the focus, or is open while nothing has it and no record of this list is.
    const panel = here?.closest(PANEL) ?? (id === null && here === document.body ? document.querySelector(`${PANEL}:has(> .dodd-panel)`) : null);
    if (!inList && panel && !panel.parentElement!.contains(list.current)) return;
    const onTitle = Boolean(here?.matches("h2[tabindex='-1']") && here.closest(".dodd-page > [data-part='panel']"));
    if (arrow ? e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTypingTarget(e.target) || !(inList || ((onTitle || here === document.body) && place() >= 0)) : !singleKeyAllowed(e)) return;
    const links = all();
    const shown = links.filter((a) => !a.closest("details:not([open])"));
    const was = stood.current;
    const left = was && was.id === id && was.shows === shows && place() < 0 ? was.at : null;
    // The focus of the open row went to the one that stands there now: that one is the next, and not where the reader is.
    const standsIn = left !== null && here !== null && here === movedTo?.current && here === links[Math.min(left, links.length - 1)];
    const from = inList && here !== list.current && !standsIn ? here : links[place()];
    const gone = from ? null : left;
    const down = e.key === "ArrowDown" || e.key === "j";
    const side = down ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const ahead = from ? shown.filter((a) => a !== from && from.compareDocumentPosition(a) & side)
      : gone !== null ? shown.filter((a) => down === links.indexOf(a) >= gone) : down ? shown : [];
    const next = ahead.at(down ? 0 : -1);
    if (!next) return; // past the last row, or no rows at all: the page scrolls as it does without this
    e.preventDefault();
    next.focus({ preventScroll: true });
    // Stepped to now. One that has the focus already says nothing of it, and one that doesn't open here would be the next for ever.
    if (movedTo) movedTo.current = null;
    next.closest(RECORD)?.scrollIntoView({ block: "nearest" });
    const to = cardOf(next) ?? ids[links.indexOf(next)];
    own.current = next;
    // Also for the drawn record: after j and k in a row it is no longer the one in the address, and an open one isn't opened again.
    if (record && id !== null && to !== undefined && window.matchMedia(BESIDE).matches) {
      stepped.current = to;
      record.open(to);
    }
  };
  const latest = useRef(press);
  useEffect(() => { latest.current = press; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => latest.current(e);
    const pressed = (e: Event) => {
      const link = (e.target as Element).closest<HTMLElement>(LINK);
      if (!link || !list.current?.contains(link)) return;
      own.current = link;
      stepped.current = null;
    };
    window.addEventListener("keydown", on);
    window.addEventListener("click", pressed, true); // before the record opens
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("click", pressed, true);
    };
  }, [list]);
  return () => { seen.current.done = true; };
}

function dialogOpen() {
  return document.querySelector('[aria-modal="true"], dialog[open]') !== null;
}
