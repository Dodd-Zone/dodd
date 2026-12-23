"use client";

// Focus handling for a modal dialog (role="dialog", aria-modal="true"): Tab and
// Shift+Tab stay inside it, Escape closes it from anywhere on the page, and on
// close focus goes back to the control that opened it. Before this, Tab walked
// out into the page behind the palette and the capture dialog, Escape did
// nothing once focus was outside, and closing left focus on <body>.
//
// Call it before the dialog's early `if (!open) return null`, and put the ref on
// the element that carries role="dialog". An optional data-initial-focus
// overrides the first focusable element. An Escape that something inside
// already handled (a select or a date picker closing itself calls
// preventDefault) is left alone.
//
// { inline: true } is for a panel that sits beside the page rather than over
// it (the Inspector above 1240px): focus is not moved or trapped, and Escape
// closes it only when no modal (a dialog, the palette) is open and focus is
// not in a text field, so typing in the page is never interrupted. Closing
// still returns focus to the opener.
//
// { inertPage: true } (the inspectors' sheet and full page) also marks everything outside the dialog `inert` while it is
// open, so nothing behind it can take focus or be reached by a screen reader's virtual cursor (DS19, DS39; design
// review S9). It walks from the dialog up to <body> and marks each sibling on the way, except a scrim (a tap on it
// closes the sheet), another modal, a live region and anything already inert, and clears only what it marked. Only a
// direct sibling is checked for those: a live region (role="status", aria-live) nested inside a marked sibling goes inert
// with it and is silent until the sheet closes, which is right for the page the sheet covers.

import { useEffect, useRef } from "react";

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

// The last element focused outside any modal. A dialog's autoFocus field takes
// focus while it renders, before this hook's effect runs, so "what was focused
// when the effect ran" would be the dialog's own field; this remembers the
// opener instead.
let lastOutside: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (e) => {
      const t = e.target;
      if (t instanceof HTMLElement && t !== document.body && !t.closest('[aria-modal="true"]')) lastOutside = t;
    },
    true,
  );
}

/** A text field, where Escape belongs to the field (clearing, closing a popup, leaving it). */
export const TYPING = "input,textarea,select,[contenteditable=''],[contenteditable='true']";

/** Marks every element outside `node` inert; returns the undo. */
function inertOutside(node: HTMLElement): () => void {
  const marked: HTMLElement[] = [];
  for (let el: HTMLElement | null = node; el && el !== document.body; el = el.parentElement) {
    for (const sib of el.parentElement?.children ?? []) {
      if (sib === el || !(sib instanceof HTMLElement) || sib.inert) continue;
      if (sib.matches("script,style,template,.c-scrim,[aria-live],next-route-announcer,nextjs-portal") || sib.matches(MODAL) || sib.querySelector(MODAL)) continue;
      sib.inert = true;
      marked.push(sib);
    }
  }
  return () => {
    for (const el of marked) el.inert = false;
  };
}

const MODAL = '[aria-modal="true"], dialog[open]';

export function useModalFocus<T extends HTMLElement>(
  open: boolean,
  onClose: () => void,
  { inline = false, inertPage = false }: { inline?: boolean; inertPage?: boolean } = {},
) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    const node = ref.current;
    const opener =
      active instanceof HTMLElement && active !== document.body && !node?.contains(active) ? active : lastOutside;
    if (!inline && node && !node.contains(active)) {
      (node.querySelector<HTMLElement>("[data-initial-focus]") ?? node.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    }

    const onKey = (e: KeyboardEvent) => {
      const dialog = ref.current;
      if (!dialog || e.defaultPrevented) return;
      if (inline) {
        if (e.key !== "Escape" || e.isComposing || document.querySelector('[aria-modal="true"], dialog[open]')) return;
        if (e.target instanceof Element && e.target.closest(TYPING)) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      // Only the topmost modal answers (a notice over the capture dialog, say);
      // the later one in the document is on top.
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals[modals.length - 1] !== dialog) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (e.shiftKey ? !inside || active === first || active === dialog : !inside || active === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };

    document.addEventListener("keydown", onKey);
    const restore = inertPage && !inline && node ? inertOutside(node) : null;
    return () => {
      document.removeEventListener("keydown", onKey);
      restore?.();
      // After the dialog unmounts; a navigation may have removed the opener.
      // A dialog still in the page did not close: React's development double
      // run of a new effect cleans up once while the dialog stays mounted.
      if (opener) setTimeout(() => {
        const modals = document.querySelectorAll('[aria-modal="true"]');
        const top = modals[modals.length - 1];
        // Somebody who went on to another row by then keeps the focus there.
        const nowhere = !document.activeElement || document.activeElement === document.body;
        if (nowhere && !node?.isConnected && opener.isConnected && (!top || top.contains(opener))) opener.focus();
      }, 0);
    };
  }, [open, inline, inertPage]);

  return ref;
}

/** The control that last had the focus outside every modal: where focus goes back when an opener has gone, such as a row of the palette. */
export const lastOutsideFocus = (): HTMLElement | null => (lastOutside?.isConnected ? lastOutside : null);
