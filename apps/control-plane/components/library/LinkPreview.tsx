"use client";

// Hover / focus preview for [[wiki-links]] inside the rendered document.
//
// The links are server-rendered HTML (lib/links.ts), not React elements, so
// this listens on the container rather than on each anchor, the same way the
// Reader delegates clicks. Following a link to find out what it is costs a
// full navigation and loses the reading position; the card answers "what is
// this and is it the current one" without leaving the page.
//
// The card is portalled to <body>: .reader-body is a size container, and
// containment makes it the containing block for position: fixed, which would
// clip the card at the reader's edge.

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { KindChip, StatusBadge } from "@/components/ui/Chips";

export interface PreviewData {
  id: string;
  title: string;
  kind: string | null;
  status: string | null;
  date: string;
  excerpt: string;
  supersededBy: { id: string | null; title: string } | null;
}

type Target = { type: "resolved"; id: string } | { type: "broken"; name: string };

interface Shown {
  target: Target;
  rect: DOMRect;
}

const HOVER_DELAY_MS = 300;
const CARD_WIDTH = 340;
const CARD_EST_HEIGHT = 200;

// Module-level so previews survive switching documents: the same few targets
// get hovered again and again while reading around a mission.
const cache = new Map<string, PreviewData | null>();
const inflight = new Map<string, Promise<PreviewData | null>>();

function loadPreview(id: string): Promise<PreviewData | null> {
  if (cache.has(id)) return Promise.resolve(cache.get(id) ?? null);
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

function targetOf(a: HTMLAnchorElement): Target | null {
  if (a.classList.contains("broken")) {
    return { type: "broken", name: a.dataset.brokenName || a.textContent || "" };
  }
  return a.dataset.targetId ? { type: "resolved", id: a.dataset.targetId } : null;
}

export function LinkPreview({
  containerRef,
  html,
}: {
  containerRef: RefObject<HTMLElement | null>;
  // Re-attach when the document changes; the container element is reused.
  html: string;
}) {
  const tooltipId = useId();
  const [shown, setShown] = useState<Shown | null>(null);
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
      const target = targetOf(a);
      if (!target) return;
      anchor.current = a;
      timer.current = window.setTimeout(() => {
        timer.current = null;
        if (anchor.current !== a) return;
        visible.current = true;
        a.setAttribute("aria-describedby", tooltipId);
        setShown({ target, rect: a.getBoundingClientRect() });
        if (target.type === "broken") return;
        const id = target.id;
        setData(cache.has(id) ? cache.get(id) : undefined);
        loadPreview(id).then((d) => {
          // The pointer may have moved on while this was loading.
          if (anchor.current === a) setData(d);
        });
      }, HOVER_DELAY_MS);
    };

    const anchorFrom = (t: EventTarget | null) =>
      t instanceof Element ? (t.closest("a.wiki-link") as HTMLAnchorElement | null) : null;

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
      // The Library closes the reader on Escape from a window listener. With a
      // card open, Escape means "close the card", so it stops here.
      e.stopPropagation();
      hide();
    };

    el.addEventListener("mouseover", onOver);
    el.addEventListener("mouseout", onOut);
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKey);
    // Capture phase: scroll does not bubble, and the scroller is .reader-body,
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

  // Below the link, flipped above when it would run off the bottom; clamped to
  // the viewport horizontally.
  const { rect } = shown;
  const gap = 6;
  const below = rect.bottom + gap + CARD_EST_HEIGHT < window.innerHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - CARD_WIDTH - 8));
  const style: React.CSSProperties = below
    ? { left, top: rect.bottom + gap }
    : { left, bottom: window.innerHeight - rect.top + gap };

  return createPortal(
    <div id={tooltipId} role="tooltip" className="link-preview" style={style}>
      {shown.target.type === "broken" ? (
        <>
          <div className="link-preview-title">No document named &ldquo;{shown.target.name}&rdquo;</div>
          <div className="link-preview-hint">Click the link to capture it as a new item.</div>
        </>
      ) : data === undefined ? (
        <div className="link-preview-hint">Loading…</div>
      ) : data === null ? (
        <div className="link-preview-hint">Preview unavailable.</div>
      ) : (
        <>
          <div className="link-preview-meta">
            {data.kind && <KindChip kind={data.kind} />}
            {data.status && <StatusBadge status={data.status} />}
            {data.date && <span className="link-preview-date">{data.date.slice(0, 10)}</span>}
          </div>
          <div className="link-preview-title">{data.title}</div>
          {data.supersededBy && (
            <div className="link-preview-superseded">Superseded by {data.supersededBy.title}</div>
          )}
          {data.excerpt && <p className="link-preview-excerpt">{data.excerpt}</p>}
        </>
      )}
    </div>,
    document.body
  );
}
