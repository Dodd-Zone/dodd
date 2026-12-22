'use client';
import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { slot, toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { LOADING, moreWords, showMoreTree, type ShowMoreOptions } from './tree.ts';

export interface ShowMoreProps extends ShowMoreOptions {
  /** Load the next records. Not called while loading. */
  onMore: () => void;
}

/** Show more: loads the next page of a list. Style it with `show-more.css`, `button.css` and `focus.css`. */
export function ShowMore({ onMore, ...options }: ShowMoreProps): ReactElement {
  const { state = 'idle', count } = options;
  const end = useRef<HTMLSpanElement>(null);
  /** The button has focus. React reports no blur for an element it removes, so this still says so when it is gone. */
  const held = useRef(false);
  useLayoutEffect(() => {
    if (state !== 'end' || !held.current) return;
    held.current = false;
    if (!document.activeElement || document.activeElement === document.body) end.current?.focus({ preventScroll: true });
  }, [state]);
  const button = (
    <Button busy={state === 'loading'} busyLabel={LOADING} onClick={(e) => { refuseSecondPress(e.nativeEvent); onMore(); }} onFocus={() => { held.current = true; }} onBlur={() => { held.current = false; }}>
      {moreWords(count)}
    </Button>
  );
  return toReact(showMoreTree(options, slot('button')), { slots: { button }, parts: { end: { ref: end } } });
}
