'use client';
import { useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Button } from '../button/Button.tsx';
import { CopyButton } from '../copy/CopyButton.tsx';
import type { CopyEvents } from '../copy/use-copy.ts';
import { watchScrollers } from '../document/watch.ts';
import { toReact } from '../react.ts';
import { refuseSecondPress } from '../second-press.ts';
import { statusTree, type StatusName } from '../status/glyphs.ts';
import { statusOf } from '../status/label.ts';
import { textOf, textOr } from '../text.ts';
import { useFollowEnd } from '../use-follow-end.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { logLines } from './lines.ts';

export interface LogProps extends CopyEvents {
  /** Names it, for assistive technology: "Log of maintenance-review, 22 Dec 03:00". */
  label: string;
  /** What the host has of the log, to the letter. `undefined`: it is being fetched. `null`: there is none, or it could not be read. */
  text: string | null | undefined;
  /** `text` is the whole log and not only its end. Only then it can be copied, because an end alone would pass for all of it. */
  whole: boolean;
  /** How the run stands: a word from data, or a kind with its label. */
  status?: string | { kind: StatusName; label?: string } | null;
  /** Why there is no log, and what to do: "This run kept no log." */
  reason?: string | null;
  /** Fetches it again. */
  onRetry?: () => void;
  className?: string;
}

/** Lines drawn at once, from the end. */
const PAGE = 2_000;

/** Log: what a run wrote, line by line. Style it with `log.css`, `status.css`, `copy.css`, `button.css` and `focus.css`. */
export function Log({ label, text, whole, status, reason, onRetry, write, onResult, className }: LogProps): ReactElement {
  const known = typeof text === 'string';
  const lines = useMemo(() => (known ? logLines(text) : []), [known, text]);
  const [room, setRoom] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);
  const state = status === undefined ? undefined : typeof status === 'object' && status !== null ? status : statusOf(status);
  const running = state?.kind === 'running' || state?.kind === 'active';
  const onScroll = useFollowEnd(box, text, true);
  const first = Math.max(0, lines.length - room);
  const some = lines.length > 0;
  useLayoutEffect(() => (some && box.current ? watchScrollers([box.current]) : undefined), [some]);
  // Earlier lines take the place of their button: reading goes on with the first of them.
  const focus = useLostFocus(() => box.current?.querySelector<HTMLElement>('[data-part="line"]'));
  const earlier = () => {
    const before = box.current && box.current.scrollHeight - box.current.scrollTop;
    setRoom(room + PAGE);
    // What was in sight stays there, also where the browser does not see to it.
    requestAnimationFrame(() => { if (box.current && before !== null) box.current.scrollTop = box.current.scrollHeight - before; });
  };

  const words = text === undefined ? 'Fetching the log…' : !known ? 'Log unavailable' : some ? '' : running ? 'Nothing written yet.' : 'This log is empty.';
  const copies = known && whole === true && text !== '';
  return (
    <section className={className ? `dodd-log ${className}` : 'dodd-log'} aria-label={textOr(label, 'Log')}>
      {state || copies ? (
        <div data-part="header">
          <span data-part="status" role="status">{state ? toReact(statusTree(state.kind, { label: state.label })) : null}</span>
          {copies ? <CopyButton value={text} label="Copy whole log" words write={write} onResult={onResult} /> : null}
        </div>
      ) : null}
      {some && whole !== true ? <p data-part="note">{`Only the end of this log: its last ${lines.length === 1 ? 'line' : `${lines.length} lines`}. What came before is not shown.`}</p> : null}
      {/* Always there, so that a change of it is announced. */}
      <div data-part="none" role="status">
        {words ? <span data-part="words">{words}</span> : null}
        {!known && text !== undefined && textOf(reason) ? <span data-part="reason" dir="auto">{textOf(reason)}</span> : null}
      </div>
      {!known && text !== undefined && onRetry ? <div data-part="retry"><Button onClick={(e) => { refuseSecondPress(e.nativeEvent); onRetry(); }}>Try again</Button></div> : null}
      {some ? (
        <div ref={box} {...focus} onScroll={onScroll} className="dodd-focus" data-part="lines" role="group" aria-label="Lines" dir="ltr">
          <div>
            {first > 0 ? <div data-part="earlier"><Button variant="quiet" onClick={(e) => { refuseSecondPress(e.nativeEvent); earlier(); }}>{`Show ${Math.min(PAGE, first)} earlier lines`}</Button></div> : null}
            {lines.slice(first).map((line, i) => (
              <div key={first + i} data-part="line" className={i === 0 ? 'dodd-focus' : undefined} tabIndex={i === 0 ? -1 : undefined} data-error={line.error || undefined} data-now={(running && first + i === lines.length - 1) || undefined}>
                {line.time ? <span data-part="time">{line.time}</span> : null}
                <span data-part="text">{line.text}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
