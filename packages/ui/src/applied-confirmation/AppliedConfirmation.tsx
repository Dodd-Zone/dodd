'use client';
import { useEffect, useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { glyphTree } from '../status/glyphs.ts';
import { countOf, textOr } from '../text.ts';
import { usePressGuard } from '../use-press-guard.ts';

/** Long enough for the check to be drawn and one line to be read or heard. */
const HEARD_MS = 2000;

export interface AppliedConfirmationProps {
  /** What changed: "verify-before-claiming is now delivered to every session". Keep the component mounted with `null` until then: only words that are added to it are announced. */
  text: string | null | undefined;
  /** It was applied before, in another tab or by somebody else: nothing was written again. */
  already?: boolean;
  /** How many more wait. At 0 it says that the queue is clear. Leave it out where there is no queue. */
  waiting?: number | null;
  /** Opens the next item. */
  onNext?: () => void;
  /** In place of "Next · 3 waiting", where what comes next doesn't wait for a decision. */
  nextLabel?: string;
  /** The way on when nothing waits, such as a LinkButton to the Overview. With `already` it stands there in any case: the way to what was decided. */
  action?: ReactNode;
  /** Called once, when the words have stood long enough: the host then opens the next item by itself. Not after a press on Next. */
  onAnnounced?: () => void;
  className?: string;
}

/** Applied confirmation: what a decision has changed, said before the next item opens. Style it with `applied-confirmation.css`, `button.css` and `focus.css`. */
export function AppliedConfirmation({ text, already = false, waiting, onNext, nextLabel, action, onAnnounced, className }: AppliedConfirmationProps): ReactElement {
  const shown = text !== null && text !== undefined;
  const words = shown ? textOr(text, already ? 'Already applied. Nothing was written again' : 'Applied') : '';
  const left = countOf(waiting);
  const tooSoon = usePressGuard(shown);
  const then = useRef(onAnnounced);
  useLayoutEffect(() => { then.current = onAnnounced; });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!words) return;
    timer.current = setTimeout(() => then.current?.(), HEARD_MS);
    return () => clearTimeout(timer.current);
  }, [words]);

  return (
    <div className={className ? `dodd-applied ${className}` : 'dodd-applied'} data-state={shown ? (already ? 'already' : 'applied') : 'none'}>
      <div data-part="words" role="status">
        {shown ? (
          <>
            <span data-part="glyph" aria-hidden="true">{toReact(glyphTree('done'))}</span>
            <span data-part="text" dir="auto">{words}</span>
            {left === 0 ? <span data-part="clear">Queue clear · nothing waits for you</span> : null}
          </>
        ) : null}
      </div>
      {shown && left && onNext ? (
        <Button
          onClick={(e) => {
            if (tooSoon(e)) return; // the second press of the double click that decided
            clearTimeout(timer.current);
            refuseSecondPress(e.nativeEvent);
            onNext();
          }}
        >
          {textOr(nextLabel, `Next · ${left} waiting`)}
        </Button>
      ) : null}
      {shown && (already || !left) ? action : null}
    </div>
  );
}
