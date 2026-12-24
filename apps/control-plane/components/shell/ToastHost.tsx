"use client";

// The one place for toasts, on every page and through a change of page: any client code calls toast(). It stands above the phone's tab
// bar (--toast-bottom in app/styles/dodd-record.css), above the footer of a record (the Side panel) and above a Save bar (DraftBar).

import { useEffect } from "react";
import { Toasts, useToasts, type ToastItem } from "@dodd/ui";

let push: ((toast: Omit<ToastItem, "id">) => () => void) | null = null;

/** Says that something is done, or that it failed where nothing on the page can say so. What it gives takes the message away again, for one that is over. */
export function toast(text: string, more: Omit<ToastItem, "id" | "text"> = {}): () => void {
  return push?.({ text, ...more }) ?? (() => {});
}

export function ToastHost() {
  const { toasts, show, dismiss } = useToasts();
  useEffect(() => {
    push = (one) => { const id = show(one); return () => dismiss(id); };
    return () => { push = null; };
  }, [show, dismiss]);
  // How much of the window's lower edge the keyboard of a phone covers; less than 100px is the browser's own bar.
  useEffect(() => {
    const seen = window.visualViewport;
    const measure = () => {
      const covered = seen!.scale > 1.01 ? 0 : window.innerHeight - seen!.height - seen!.offsetTop;
      document.documentElement.style.setProperty("--keyboard", `${covered > 100 ? Math.round(covered) : 0}px`);
    };
    // Its place changes also when the page is pushed up under the keyboard.
    for (const name of ["resize", "scroll"]) seen?.addEventListener(name, measure);
    return () => { for (const name of ["resize", "scroll"]) seen?.removeEventListener(name, measure); };
  }, []);
  return <Toasts toasts={toasts} onDismiss={dismiss} />;
}
