"use client";

// The document that a pack wrote, as high as what is in it, at least as high as the room that is left in the window. It can run nothing
// (lib/snapshot-document.ts), so this page measures it and follows its links. Pinned by e2e/specs/42-pack-pages.spec.mjs.

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useReducer, useRef } from "react";
import { snapshotDocument, snapshotLink, SNAPSHOT_SANDBOX } from "@/lib/snapshot-document";

const OWN = "about:srcdoc";
const LEAST = 240;

/** From where the frame begins to the end of the window; on a phone, where the page scrolls as a whole, the least. */
function roomOf(frame: HTMLElement): number {
  if (!window.matchMedia("(min-width: 761px)").matches) return LEAST;
  const page = frame.closest(".dodd-page");
  const under = page ? Number.parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0;
  return Math.max(LEAST, Math.floor(window.innerHeight - (frame.getBoundingClientRect().top + (frame.closest("main")?.scrollTop ?? 0) + window.scrollY) - under - 2));
}

/**
 * It is measured at one height, never at the one it has. A document that still does not fit in the height it asked for follows its window
 * (`100vh`), and would grow without end: it keeps the room and scrolls inside. While this lasts the box around the frame keeps its height,
 * so that the page does not move.
 */
function fit(frame: HTMLIFrameElement, doc: Document) {
  const box = frame.parentElement!;
  const root = doc.documentElement;
  const over = () => root.scrollHeight - root.clientHeight;
  const room = roomOf(frame);
  box.style.minHeight = `${box.offsetHeight}px`;
  frame.style.height = `${room}px`;
  if (over() > 0) {
    const across = Math.max(0, frame.clientHeight - root.clientHeight); // the bar of a table that is wider than the window
    frame.style.height = `${root.scrollHeight + across + 1}px`;
    if (over() > 0) frame.style.height = `${room}px`;
  }
  box.style.minHeight = "";
}
const nameOf = (place: string) => {
  try {
    return decodeURIComponent(place);
  } catch {
    return place;
  }
};

/** Give it a `key` of the snapshot's time: a new document in the same frame would be a step of its own for Back. */
export function SnapshotFrame({ title, html }: { title: string; html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const router = useRouter();
  const [turn, again] = useReducer((n: number) => n + 1, 0);
  const text = useMemo(() => snapshotDocument(html), [html]);

  useEffect(() => {
    const el = frame.current!;
    let end = () => {};
    const begin = () => {
      end();
      const doc = el.contentDocument;
      // It left for another address all the same: its own document once more.
      if (doc?.URL !== OWN) return turn < 3 ? again() : undefined;
      let next = 0;
      const look = () => {
        cancelAnimationFrame(next);
        next = requestAnimationFrame(() => fit(el, doc));
      };
      const press = (e: MouseEvent) => {
        const link = (e.target as Element | null)?.closest?.("a[href], area[href]");
        if (!link) return;
        e.preventDefault();
        const to = snapshotLink(link.getAttribute("href")!, window.location.href);
        if (to?.kind === "place") doc.getElementById(nameOf(to.to))?.scrollIntoView();
        else if (to?.kind === "website" || (to && (e.ctrlKey || e.metaKey || e.shiftKey))) window.open(to.to, "_blank", "noopener,noreferrer");
        else if (to) router.push(to.to);
      };
      const size = new ResizeObserver(look);
      if (doc.body) size.observe(doc.body);
      size.observe(el.parentElement!);
      window.addEventListener("resize", look);
      doc.addEventListener("click", press);
      fit(el, doc);
      end = () => {
        cancelAnimationFrame(next);
        size.disconnect();
        window.removeEventListener("resize", look);
        doc.removeEventListener("click", press);
      };
    };
    el.addEventListener("load", begin);
    // The page's own HTML has the frame already, so it may have been there before this.
    if (el.contentDocument?.URL === OWN && el.contentDocument.readyState === "complete") begin();
    return () => {
      el.removeEventListener("load", begin);
      end();
    };
  }, [text, turn, router]);

  return <div data-part="document"><iframe key={turn} ref={frame} title={title} sandbox={SNAPSHOT_SANDBOX} referrerPolicy="no-referrer" srcDoc={text} /></div>;
}
