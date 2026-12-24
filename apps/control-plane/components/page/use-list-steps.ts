"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { isTypingTarget, singleKeyAllowed } from "@/lib/shortcuts";

const LINK = "a[data-part='title']";
/** Where the record stands beside its list, and not over it. As in app/styles/dodd-page.css. */
export const BESIDE = "(min-width: 1241px)";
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
 * along; without one, and in a list whose rows lead to pages of their own (no `record`), only the focus moves. Where the open row has left the list,
 * such as a task that was set to Done under "Open", the steps go on from where it stood.
 * `ids`: the records of the drawn rows, in their order; none for a board. Returns `stay()`: a filter or the search changes by hand, and from then on the
 * place in the list is the reader's, also when the open record's row goes and comes back. Where it stood says nothing about the rows that are found then:
 * the steps begin at the first one.
 */
export function useListSteps(list: RefObject<HTMLElement | null>, record: OpenRecord<never> | undefined, ids: readonly string[]) {
  const id = record?.id ?? null;
  const at = id === null ? -1 : ids.indexOf(id);
  const drawn = at >= 0;
  const all = () => Array.from(list.current?.querySelectorAll<HTMLElement>(LINK) ?? []);

  const place = () => (drawn || id === null ? at : all().findIndex((link) => cardOf(link) === id));
  /** Where the open record stood last. `other`: the reader has changed what the list shows since it opened, and then that says nothing. */
  const stood = useRef<{ id: string | null; at: number | null; other: boolean }>({ id, at: null, other: false });
  useLayoutEffect(() => {
    if (stood.current.id !== id) stood.current = { id, at: null, other: false };
    const now = place();
    if (now >= 0 && !stood.current.other) stood.current.at = now;
  });

  const seen = useRef({ id, done: false });
  useLayoutEffect(() => {
    if (seen.current.id !== id) seen.current = { id, done: false };
    if (!drawn || seen.current.done) return;
    seen.current.done = true;
    all()[at]?.closest(RECORD)?.scrollIntoView({ block: "nearest" });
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
    const onTitle = Boolean(here?.matches("h2[tabindex='-1']") && here.closest(".dodd-page > [data-part='panel']"));
    if (arrow ? e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTypingTarget(e.target) || !(inList || ((onTitle || here === document.body) && place() >= 0)) : !singleKeyAllowed(e)) return;
    const links = all();
    const shown = links.filter((a) => !a.closest("details:not([open])"));
    const from = inList && here !== list.current ? here : links[place()];
    const down = e.key === "ArrowDown" || e.key === "j";
    const side = down ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const gone = !from && stood.current.id === id ? stood.current.at : null;
    const ahead = from ? shown.filter((a) => a !== from && from.compareDocumentPosition(a) & side)
      : gone !== null ? shown.filter((a) => down === links.indexOf(a) >= gone) : down ? shown : [];
    const next = ahead.at(down ? 0 : -1);
    if (!next) return; // past the last row, or no rows at all: the page scrolls as it does without this
    e.preventDefault();
    next.focus({ preventScroll: true });
    next.closest(RECORD)?.scrollIntoView({ block: "nearest" });
    const to = cardOf(next) ?? ids[links.indexOf(next)];
    if (record && id !== null && to !== undefined && window.matchMedia(BESIDE).matches) {
      stepped.current = to;
      record.open(to);
    }
  };
  const latest = useRef(press);
  useEffect(() => { latest.current = press; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => latest.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  return () => {
    seen.current.done = true;
    stood.current = { id, at: null, other: true };
  };
}

function dialogOpen() {
  return document.querySelector('[aria-modal="true"], dialog[open]') !== null;
}
