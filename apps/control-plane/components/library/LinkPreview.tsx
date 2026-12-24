"use client";

// Hover / focus preview for the links to other documents in an open one.
//
// The links in its text are server-rendered HTML (lib/markdown.ts), not React
// elements, so this listens on the container rather than on each anchor, the
// same way DocumentPanel.tsx follows them. Following a link to find out what it
// is loses the reading position; the card answers "what is this and is it the
// current one" without leaving the document.
//
// The card is portalled to <body>: the panel is a size container, and
// containment makes it the containing block for position: fixed, which would
// clip the card at the panel's edge.

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Status, Tag, Time } from "@dodd/ui";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { stateOfDocument, typeLabel } from "@/lib/pages/library-fields";

export interface PreviewData {
  id: string;
  title: string;
  kind: string | null;
  status: string | null;
  date: string;
  excerpt: string;
  supersededBy: { id: string | null; title: string } | null;
}

const HOVER_DELAY_MS = 300;
const CARD_WIDTH = 340;
const CARD_EST_HEIGHT = 200;

// Module-level so previews survive switching documents: the same few targets
// get hovered again and again while reading around a mission. What is kept is
// shown at once and read again all the same, so an old title goes.
const cache = new Map<string, PreviewData | null>();
const inflight = new Map<string, Promise<PreviewData | null>>();

function loadPreview(id: string): Promise<PreviewData | null> {
  let p = inflight.get(id);
  if (!p) {
    p = fetch(`/api/items/preview?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? (r.json() as Promise<PreviewData>) : null))
      .catch(() => null)
      .then((data) => {
        cache.set(id, data);
        inflight.delete(id);
        return data;
      });
    inflight.set(id, p);
  }
  return p;
}

const LINK = "a[href^='/library?item=']";
const documentOf = (a: HTMLAnchorElement) => new URL(a.href).searchParams.get("item");

export function LinkPreview({
  containerRef,
  html,
}: {
  containerRef: RefObject<HTMLElement | null>;
  // Re-attach when the document changes; the container element is reused.
  html: string;
}) {
  const tooltipId = useId();
  const timeZone = useWorkspaceZone() ?? "UTC";
  const [shown, setShown] = useState<DOMRect | null>(null);
  const [data, setData] = useState<PreviewData | null | undefined>(undefined);
  const timer = useRef<number | null>(null);
  const anchor = useRef<HTMLAnchorElement | null>(null);
  const visible = useRef(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const clearTimer = () => {
      if (timer.current != null) window.clearTimeout(timer.current);
      timer.current = null;
    };

    const hide = () => {
      clearTimer();
      anchor.current?.removeAttribute("aria-describedby");
      anchor.current = null;
      visible.current = false;
      setShown(null);
    };

    // Scroll, resize and Escape act on a card that is on screen, not on one
    // still waiting out the delay. Tabbing to an off-screen link makes the
    // browser scroll it into view right after focus; cancelling the pending
    // card there meant keyboard users never saw one. The position is read when
    // the timer fires, so a scroll before then is harmless.
    const hideVisible = () => {
      if (visible.current) hide();
    };

    const schedule = (a: HTMLAnchorElement) => {
      if (anchor.current === a) return;
      hide();
      const id = documentOf(a);
      if (!id) return;
      a.removeAttribute("title"); // the browser's own tooltip would stand on the card
      anchor.current = a;
      timer.current = window.setTimeout(() => {
        timer.current = null;
        if (anchor.current !== a) return;
        visible.current = true;
        a.setAttribute("aria-describedby", tooltipId);
        setShown(a.getBoundingClientRect());
        setData(cache.get(id) ?? undefined);
        loadPreview(id).then((d) => {
          // The pointer may have moved on while this was loading.
          if (anchor.current === a) setData(d);
        });
      }, HOVER_DELAY_MS);
    };

    const anchorFrom = (t: EventTarget | null) =>
      t instanceof Element ? t.closest<HTMLAnchorElement>(LINK) : null;

    const onOver = (e: MouseEvent) => {
      const a = anchorFrom(e.target);
      if (a) schedule(a);
    };
    const onOut = (e: MouseEvent) => {
      const a = anchorFrom(e.target);
      if (!a || a !== anchor.current) return;
      // Moving between a link's own child nodes is not leaving it.
      if (e.relatedTarget instanceof Node && a.contains(e.relatedTarget)) return;
      hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const a = anchorFrom(e.target);
      if (a) schedule(a);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (anchorFrom(e.target) === anchor.current) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !visible.current) return;
      // Escape closes the panel, too. With a card open it means "close the card", so it stops here.
      e.preventDefault();
      e.stopPropagation();
      hide();
    };

    el.addEventListener("mouseover", onOver);
    el.addEventListener("mouseout", onOut);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKey);
    // Capture phase: scroll does not bubble, and the scroller is the panel,
    // not the window. A card left behind at the old position points at nothing.
    window.addEventListener("scroll", hideVisible, true);
    window.addEventListener("resize", hideVisible);
    return () => {
      hide();
      el.removeEventListener("mouseover", onOver);
      el.removeEventListener("mouseout", onOut);
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hideVisible, true);
      window.removeEventListener("resize", hideVisible);
    };
  }, [containerRef, html, tooltipId]);

  if (!shown || typeof document === "undefined") return null;

  const state = data?.status && data.kind !== "report" ? stateOfDocument({ kind: data.kind ?? "", status: data.status }) : undefined;
  // Below the link, flipped above when it would run off the bottom; clamped to
  // the viewport horizontally.
  const rect = shown;
  const gap = 6;
  const below = rect.bottom + gap + CARD_EST_HEIGHT < window.innerHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 8));
  const style: React.CSSProperties = below
    ? { left, top: rect.bottom + gap }
    : { left, bottom: window.innerHeight - rect.top + gap };

  return createPortal(
    <div id={tooltipId} role="tooltip" className="dodd-link-card" style={style}>
      {data === undefined ? (
        <p data-part="hint">Loading…</p>
      ) : data === null ? (
        <p data-part="hint">Preview unavailable.</p>
      ) : (
        <>
          <div data-part="facts">
            {data.kind ? <Tag label={typeLabel(data.kind)} kind="kind" /> : null}
            {state ? <Status kind={state.kind} label={state.label} /> : null}
            {data.date ? <Time value={data.date} now={new Date()} timeZone={timeZone} format="date" exact={false} /> : null}
          </div>
          <p data-part="title">{data.title}</p>
          {data.supersededBy ? <p data-part="replaced">Replaced by “{data.supersededBy.title}”</p> : null}
          {data.excerpt ? <p data-part="text">{data.excerpt}</p> : null}
        </>
      )}
    </div>,
    document.body
  );
}
