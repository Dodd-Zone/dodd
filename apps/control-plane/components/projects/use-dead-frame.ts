"use client";

import { useEffect, useRef, type RefObject } from "react";

/** So many moves in a row over the frame are no accident: it is dead. */
const MOVES = 3;
/** How long the frame is narrower, and how long the browser has after that before another sign counts. */
const NARROW_MS = 100, REST_MS = 100;
/** So often the frame is woken, then it is loaded anew. */
const WAKES = 2;

/**
 * The net for a frame that gets no presses. Now and then the browser goes on sending every press to the page after a frame was shown, although
 * the frame is there and draws itself. That was measured and not explained; the counts are in pull request 425. The page can tell: over a
 * frame that works it gets no press at all. A frame that is dead gets another width for a moment, which nearly always brings it back, and after
 * two of these `renew` is called, unless the owner's input ever reached the document (`reached`): what was typed there would be gone.
 */
export function useDeadFrame(frame: RefObject<HTMLIFrameElement | null>, shown: boolean, reached: RefObject<boolean>, renew: () => void) {
  const latest = useRef(renew);
  useEffect(() => { latest.current = renew; });
  useEffect(() => {
    const it = frame.current;
    if (!shown || !it) return;
    let wakes = 0, moves = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const dead = () => {
      moves = 0;
      if (timer !== undefined || wakes > WAKES) return;
      if (++wakes > WAKES) {
        if (!reached.current) latest.current();
        return;
      }
      it.style.maxWidth = "calc(100% - 20px)";
      timer = setTimeout(() => {
        it.style.maxWidth = "";
        timer = setTimeout(() => { timer = undefined; }, REST_MS);
      }, NARROW_MS);
    };
    // The browser may tell the page of a single move when the pointer comes in, and of every one while a button that was pressed in the page is held.
    const onMove = (event: PointerEvent) => { if (event.buttons === 0 && ++moves >= MOVES) dead(); };
    const onOut = () => { moves = 0; };
    const onDown = (event: PointerEvent) => { if (event.isPrimary) dead(); };
    // The press didn't reach the document, so it gives the frame no focus: that would count as the owner's input.
    const onMouseDown = (event: MouseEvent) => event.preventDefault();
    it.addEventListener("pointermove", onMove);
    it.addEventListener("pointerout", onOut);
    it.addEventListener("pointerdown", onDown);
    it.addEventListener("mousedown", onMouseDown);
    return () => {
      clearTimeout(timer);
      it.style.maxWidth = "";
      it.removeEventListener("pointermove", onMove);
      it.removeEventListener("pointerout", onOut);
      it.removeEventListener("pointerdown", onDown);
      it.removeEventListener("mousedown", onMouseDown);
    };
  }, [frame, shown, reached]);
}
