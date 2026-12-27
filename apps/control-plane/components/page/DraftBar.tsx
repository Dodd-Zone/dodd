"use client";

import { useContext, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Disclosure, SaveBar, type SaveBarProps } from "@dodd/ui";
import { RecordContext } from "./record-context";

/** Puts a control of a section into the record's footer, which stays in view: the decision, Delete, or a Save bar. */
export function RecordFooter({ children }: { children: ReactNode }) {
  const record = useContext(RecordContext);
  return record?.footer ? createPortal(children, record.footer) : null;
}

/**
 * What is stored in a field that was changed elsewhere, in full under what is typed here: until one of the two is saved or discarded. Give it
 * for each field whose text can be longer than the Save bar shows: `show={draft.theirs.includes("note")}`.
 */
export function SavedNow({ show, label, text }: { show: boolean; label: string; text: string }) {
  return show ? <Disclosure label={label} defaultOpen><pre className="dodd-task-saved">{text || "It is empty."}</pre></Disclosure> : null;
}

/** Tab may leave a control partly under the bar: Firefox and Safari take it for one in view, and of a text area every browser brings only the caret there. */
function useSeenAfterTab() {
  useEffect(() => {
    let tab = false, pressed: Node | null = null;
    const onPress = (e: Event) => { tab = e.type === "keydown" && (e as KeyboardEvent).key === "Tab"; pressed = e.type === "pointerdown" ? e.target as Node : null; };
    const onFocus = ({ target }: FocusEvent) => {
      const at = target as Element;
      // Not under a press: the page would move under the pointer. A text area also comes into view by its label, or where the page sets the focus.
      if (!at.matches("main *") || !(tab || (at.matches("textarea") && !at.contains(pressed)))) return;
      // After the browser's own scrolling, which Safari does with the next frame.
      requestAnimationFrame(() => setTimeout(() => {
        const { left, width, top, bottom } = at.getBoundingClientRect();
        const seen = (y: number) => { const on = document.elementFromPoint(left + width / 2, y); return on !== null && (at.contains(on) || on.contains(at)); };
        if (at === document.activeElement && !(seen(top + 1) && seen(bottom - 1))) at.scrollIntoView({ block: "nearest", behavior: "instant" });
      }));
    };
    const presses = ["keydown", "keyup", "pointerdown"];
    for (const name of presses) addEventListener(name, onPress, true);
    addEventListener("focusin", onFocus);
    return () => { for (const name of presses) removeEventListener(name, onPress, true); removeEventListener("focusin", onFocus); };
  }, []);
}

/** The Save bar of useDraft(): in the footer of the record around it, or as a strip across a page without one. */
export function DraftBar({ bar }: { bar: SaveBarProps }) {
  useSeenAfterTab();
  return useContext(RecordContext) ? <RecordFooter><SaveBar {...bar} /></RecordFooter> : <PageBar bar={bar} />;
}

function PageBar({ bar }: { bar: SaveBarProps }) {
  const strip = useRef<HTMLDivElement>(null);
  // Toasts stand above it, or an error would cover Save. The Side panel does the same for a footer.
  useLayoutEffect(() => {
    const page = document.documentElement;
    const measure = () => {
      // In a low window it goes with the form (dodd-record.css): nothing to stand above.
      const high = getComputedStyle(strip.current!).position === "static" ? 0 : strip.current!.getBoundingClientRect().height;
      if (high) page.style.setProperty("--toast-bottom", `calc(${Math.round(high)}px + var(--page-bottom) + var(--dodd-space-lg))`);
      else page.style.removeProperty("--toast-bottom");
    };
    const size = new ResizeObserver(measure);
    size.observe(strip.current!);
    addEventListener("resize", measure);
    return () => { size.disconnect(); removeEventListener("resize", measure); page.style.removeProperty("--toast-bottom"); };
  }, []);
  return <div ref={strip} className="dodd-draft-bar"><SaveBar layout="page" {...bar} /></div>;
}
