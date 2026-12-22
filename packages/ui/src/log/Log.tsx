'use client';
import { Component, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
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
import { linesGone, logLines, type LogLine } from './lines.ts';

export interface LogProps extends CopyEvents {
  /** Names it, for assistive technology: "Log of maintenance-review, 22 Dec 03:00". Another name is another run, which starts at its end again. */
  label: string;
  /** What the host has of the log, to the letter. `undefined`: it is being fetched for the first time. `null`: there is none, or it could not be read. */
  text: string | null | undefined;
  /** `text` is the whole log and not only its end. Only then it can be copied, because an end alone would pass for all of it. */
  whole: boolean;
  /** Where `text` is only the end: replaces the sentence that says so. Say where the whole log is, with its path or a link. */
  note?: ReactNode;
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

interface Place { line: Element; y: number }

/** Keeps the line at the top of a box that scrolls where it is, while lines come or go above it. Not every browser does. */
class KeepPlace extends Component<{ box: RefObject<HTMLElement | null>; children: ReactNode }> {
  private yOf(line: Element): number { return line.getBoundingClientRect().top - (this.props.box.current?.getBoundingClientRect().top ?? 0); }

  override getSnapshotBeforeUpdate(): Place | null {
    const lines = this.props.box.current?.querySelectorAll('[data-part="line"]');
    if (!lines?.length) return null;
    let [from, to] = [0, lines.length - 1];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (this.yOf(lines[middle]) + lines[middle].clientHeight > 0) to = middle;
      else from = middle + 1;
    }
    return { line: lines[from], y: this.yOf(lines[from]) };
  }

  override componentDidUpdate(_props: unknown, _state: unknown, place: Place | null): void {
    const box = this.props.box.current;
    if (!box || !place) return;
    // A line that is gone was among the first: the oldest one there is comes nearest to it.
    const moved = place.line.isConnected ? this.yOf(place.line) - place.y : -box.scrollTop;
    if (moved) box.scrollTop += moved;
  }

  override render(): ReactNode { return this.props.children; }
}

/** The lines of one run. `gone`: how many came before them in earlier readings, so that a line keeps its number. */
function Lines({ label, lines, gone, running }: { label: string; lines: readonly LogLine[]; gone: number; running: boolean }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [atEnd, onScroll] = useFollowEnd(box, lines, true);
  const [room, setRoom] = useState(PAGE);
  const [start, setStart] = useState(gone + Math.max(0, lines.length - PAGE));
  const end = gone + lines.length;
  // At the end the first lines make room for new ones. Further up nothing that is drawn goes away.
  const first = Math.max(gone, atEnd ? end - room : start);
  if (first !== start) setStart(first);
  useLayoutEffect(() => (box.current ? watchScrollers([box.current]) : undefined), []);
  // Earlier lines take the place of their button: reading goes on with the first of them.
  const focus = useLostFocus(() => box.current?.querySelector<HTMLElement>('[data-part="line"]'));
  const earlier = () => { setRoom(room + PAGE); setStart(first - PAGE); };
  return (
    <div ref={box} {...focus} onScroll={onScroll} className="dodd-focus" data-part="lines" role="group" aria-label={`${label}, lines`} dir="ltr">
      <div>
        <KeepPlace box={box}>
          {first > gone ? <div data-part="earlier"><Button variant="quiet" onClick={(e) => { refuseSecondPress(e.nativeEvent); earlier(); }}>{`Show ${Math.min(PAGE, first - gone)} earlier lines`}</Button></div> : null}
          {lines.slice(first - gone).map((line, i) => (
            <div key={first + i} data-part="line" className={i === 0 ? 'dodd-focus' : undefined} tabIndex={i === 0 ? -1 : undefined} data-error={line.error || undefined} data-now={(running && first + i === end - 1) || undefined}>
              {line.time ? <span data-part="time">{line.time}</span> : null}
              <span data-part="text">{line.text}</span>
            </div>
          ))}
        </KeepPlace>
      </div>
    </div>
  );
}

/** Log: what a run wrote, line by line. Style it with `log.css`, `status.css`, `copy.css`, `button.css` and `focus.css`. */
export function Log({ label, text, whole, note, status, reason, onRetry, write, onResult, className }: LogProps): ReactElement {
  const known = typeof text === 'string';
  const lines = useMemo(() => (known ? logLines(text) : []), [known, text]);
  const name = textOr(label, 'Log');
  const has = known ? text : null;
  const [seen, setSeen] = useState({ name, has, run: 0, gone: 0 });
  let now = seen;
  if (seen.name !== name || seen.has !== has) {
    const lost = seen.name === name && seen.has !== null && has !== null ? linesGone(seen.has, has) : null;
    now = { name, has, run: lost === null ? seen.run + 1 : seen.run, gone: lost === null ? 0 : seen.gone + lost };
    setSeen(now);
  }
  const state = status === undefined ? undefined : typeof status === 'object' && status !== null ? status : statusOf(status);
  const running = state?.kind === 'running' || state?.kind === 'active';
  const some = lines.length > 0;
  const fetching = text === undefined && !textOf(reason);
  const onlyEnd = (typeof note === 'string' ? note.trim() : typeof note === 'object' && note)
    || `Only the end of this log: its last ${lines.length === 1 ? 'line' : `${lines.length} lines`}. What came before is not shown.`;

  const words = fetching ? 'Fetching the log…' : !known ? 'Log unavailable' : some ? '' : running ? 'Nothing written yet.' : 'This log is empty.';
  const copies = known && whole === true && text !== '';
  return (
    <section className={className ? `dodd-log ${className}` : 'dodd-log'} aria-label={name}>
      {state || copies ? (
        <div data-part="header">
          <span data-part="status" role="status">{state ? toReact(statusTree(state.kind, { label: state.label })) : null}</span>
          {copies ? <CopyButton value={text} label="Copy whole log" words write={write} onResult={onResult} /> : null}
        </div>
      ) : null}
      {some && whole !== true ? <p data-part="note">{onlyEnd}</p> : null}
      {/* Always there, so that a change of it is announced. */}
      <div data-part="none" role="status">
        {words ? <span data-part="words">{words}</span> : null}
        {!known && !fetching && textOf(reason) ? <span data-part="reason" dir="auto">{textOf(reason)}</span> : null}
      </div>
      {!known && !fetching && onRetry ? <div data-part="retry"><Button onClick={(e) => { refuseSecondPress(e.nativeEvent); onRetry(); }}>Try again</Button></div> : null}
      {some ? <Lines key={now.run} label={name} lines={lines} gone={now.gone} running={running} /> : null}
    </section>
  );
}
