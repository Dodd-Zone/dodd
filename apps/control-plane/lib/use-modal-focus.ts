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

export function useModalFocus<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    const node = ref.current;
    const opener =
      active instanceof HTMLElement && active !== document.body && !node?.contains(active) ? active : lastOutside;
    if (node && !node.contains(active)) {
      (node.querySelector<HTMLElement>("[data-initial-focus]") ?? node.querySelector<HTMLElement>(FOCUSABLE))?.focus();
    }

    const onKey = (e: KeyboardEvent) => {
      const dialog = ref.current;
      if (!dialog || e.defaultPrevented) return;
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
    return () => {
      document.removeEventListener("keydown", onKey);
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
  }, [open]);

  return ref;
}

/** The control that last had the focus outside every modal: where focus goes back when an opener has gone, such as a row of the palette. */
export const lastOutsideFocus = (): HTMLElement | null => (lastOutside?.isConnected ? lastOutside : null);
