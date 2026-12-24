"use client";

// The one place for toasts, on every page and through a change of page: any client code calls toast(). It stands above the phone's tab
// bar (--toast-bottom in app/styles/dodd-record.css), above the footer of a record (the Side panel) and above a Save bar (DraftBar).

import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Toasts, useToasts, type ToastItem } from "@dodd/ui";

type Said = Omit<ToastItem, "id">;
let push: ((toast: Said) => () => void) | null = null;
/** Said before the place for it stood, right after the first load: each with what takes it away again. */
let early: { said: Said; end: () => void }[] = [];

/** Says that something is done, or that it failed where nothing on the page can say so. What it gives takes the message away again, for one that is over. */
export function toast(text: string, more: Omit<ToastItem, "id" | "text"> = {}): () => void {
  const said = { text, ...more };
  if (push) return push(said);
  const one = { said, end: () => { early = early.filter((e) => e !== one); } };
  early.push(one);
  return () => one.end();
}

/**
 * The messages in a React root of their own. After Back to a page that Next no longer holds, React draws nothing more in the root of the pages
 * until that page has come; while the dashboard is away the message about it has to be there all the same.
 */
export function ToastHost() {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = place.current!.appendChild(document.createElement("div"));
    const root = createRoot(at, { identifierPrefix: "toasts-" });
    root.render(<Messages />);
    // Not in the middle of React's own work on the page around it.
    return () => { setTimeout(() => { root.unmount(); at.remove(); }); };
  }, []);
  // Out of the flow: the frame lays out its children.
  return <div ref={place} style={{ position: "absolute" }} />;
}

function Messages() {
  const { toasts, show, dismiss } = useToasts();
  useEffect(() => {
    const mine = (one: Said) => { const id = show(one); return () => dismiss(id); };
    push = mine;
    for (const one of early) one.end = mine(one.said);
    early = [];
    return () => { if (push === mine) push = null; };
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
