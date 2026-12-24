"use client";

import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";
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

/** The Save bar of useDraft(): in the footer of the record around it, or as a strip across a page without one. */
export function DraftBar({ bar }: { bar: SaveBarProps }) {
  return useContext(RecordContext) ? <RecordFooter><SaveBar {...bar} /></RecordFooter> : <PageBar bar={bar} />;
}

function PageBar({ bar }: { bar: SaveBarProps }) {
  const strip = useRef<HTMLDivElement>(null);
  // Toasts stand above it, or an error would cover Save. The Side panel does the same for a footer.
  useLayoutEffect(() => {
    const page = document.documentElement;
    const size = new ResizeObserver(([strip]) => {
      const high = strip!.contentRect.height;
      if (high) page.style.setProperty("--toast-bottom", `calc(${Math.round(high)}px + var(--page-bottom) + var(--dodd-space-lg))`);
      else page.style.removeProperty("--toast-bottom");
    });
    size.observe(strip.current!);
    return () => { size.disconnect(); page.style.removeProperty("--toast-bottom"); };
  }, []);
  return <div ref={strip} className="dodd-draft-bar"><SaveBar layout="page" {...bar} /></div>;
}
