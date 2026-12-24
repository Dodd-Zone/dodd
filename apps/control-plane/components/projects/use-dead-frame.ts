"use client";

import { useEffect, useRef, type RefObject } from "react";

/** So many moves in a row over the frame are no accident: it is dead. */
const MOVES = 3;
/** How long the frame is narrower, and how long the browser has after that before another sign counts. */
const NARROW_MS = 100, REST_MS = 100;
/** So often the frame is woken, then the page gives it up. Signs that are further apart than AGAIN_MS begin the count anew. */
const WAKES = 2, AGAIN_MS = 10_000;
/** So close to its edge the page gets moves over a frame that works, too: the edge can lie between two pixels of the screen. */
const EDGE = 3;

/**
 * The net for a frame that gets no presses. Now and then the browser goes on sending every press to the page after a frame was shown, although
 * the frame is there and draws itself. That was measured and not explained; the counts are in pull request 425. The page can tell: over a
 * frame that works it gets no press at all. A frame that is dead gets another width for a moment, which nearly always brings it back. When two
 * of these didn't, `giveUp` is called. `works`: the frame took the focus, so what was said about it no longer holds.
 */
export function useDeadFrame(frame: RefObject<HTMLIFrameElement | null>, shown: boolean, giveUp: () => void, works: () => void) {
  const latest = useRef({ giveUp, works });
  useEffect(() => { latest.current = { giveUp, works }; });
  useEffect(() => {
    const it = frame.current;
    if (!shown || !it) return;
    let wakes = 0, moves = 0, last = -Infinity, timer: ReturnType<typeof setTimeout> | undefined;
    const dead = () => {
      moves = 0;
      if (timer !== undefined) return;
      const now = performance.now();
      if (now - last > AGAIN_MS) wakes = 0;
      last = now;
      if (wakes > WAKES) return;
      if (++wakes > WAKES) return latest.current.giveUp();
      it.style.maxWidth = "calc(100% - 20px)";
      timer = setTimeout(() => {
        it.style.maxWidth = "";
        timer = setTimeout(() => { timer = undefined; }, REST_MS);
      }, NARROW_MS);
    };
    const inside = ({ clientX: x, clientY: y }: PointerEvent) => {
      const box = it.getBoundingClientRect();
      return x > box.left + EDGE && x < box.right - EDGE && y > box.top + EDGE && y < box.bottom - EDGE;
    };
    // The browser may tell the page of a single move when the pointer comes in, and of every one while a button that was pressed in the page is held.
    const onMove = (event: PointerEvent) => { if (event.buttons === 0 && inside(event) && ++moves >= MOVES) dead(); };
    const onOut = () => { moves = 0; };
    const onDown = (event: PointerEvent) => { if (event.isPrimary && inside(event)) dead(); };
    const onBlur = () => setTimeout(() => {
      if (document.activeElement !== it) return;
      wakes = moves = 0;
      latest.current.works();
    }, 0);
    // The press didn't reach the document, so it gives the frame no focus: that would count as the owner's input.
    const onMouseDown = (event: MouseEvent) => event.preventDefault();
    window.addEventListener("blur", onBlur);
    it.addEventListener("pointermove", onMove);
    it.addEventListener("pointerout", onOut);
    it.addEventListener("pointerdown", onDown);
    it.addEventListener("mousedown", onMouseDown);
    return () => {
      clearTimeout(timer);
      it.style.maxWidth = "";
      window.removeEventListener("blur", onBlur);
      it.removeEventListener("pointermove", onMove);
      it.removeEventListener("pointerout", onOut);
      it.removeEventListener("pointerdown", onDown);
      it.removeEventListener("mousedown", onMouseDown);
    };
  }, [frame, shown]);
}
