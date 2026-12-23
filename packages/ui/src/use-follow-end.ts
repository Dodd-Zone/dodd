import { useCallback, useLayoutEffect, useState, type RefObject } from 'react';

/** As near to the end as counts as there. */
const NEAR_PX = 8;

/**
 * Keeps a box that scrolls at its end while `content` grows, as long as the reader has not scrolled away from it. Returns whether it is at its
 * end, and what measures that again: the `onScroll` of the box, also to be called when the reader opens or closes something in it, because then
 * nothing scrolls. Give the component that calls it a `key`, so that another content starts at its end again.
 */
export function useFollowEnd(box: RefObject<HTMLElement | null>, content: unknown, follow: boolean) {
  const [atEnd, setAtEnd] = useState(true);
  useLayoutEffect(() => {
    if (follow && atEnd && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [box, content, follow, atEnd]);
  const measure = useCallback(() => {
    const { scrollTop = 0, clientHeight = 0, scrollHeight = 0 } = box.current ?? {};
    setAtEnd(scrollHeight - clientHeight - scrollTop <= NEAR_PX);
  }, [box]);
  return [atEnd, measure] as const;
}
