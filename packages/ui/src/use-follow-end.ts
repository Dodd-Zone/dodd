import { useLayoutEffect, useRef, type RefObject } from 'react';

/** As near to the end as counts as there. */
const NEAR_PX = 8;

/** Keeps a box that scrolls at its end while `content` grows, as long as the reader has not scrolled away from it. Give `onScroll` to the box. */
export function useFollowEnd(box: RefObject<HTMLElement | null>, content: unknown, follow: boolean) {
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (follow && atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [box, content, follow]);
  return () => {
    const { scrollTop = 0, clientHeight = 0, scrollHeight = 0 } = box.current ?? {};
    atEnd.current = scrollHeight - clientHeight - scrollTop <= NEAR_PX;
  };
}
