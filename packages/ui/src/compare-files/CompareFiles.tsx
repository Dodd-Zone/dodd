'use client';
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Button } from '../button/Button.tsx';
import { Options } from '../choice/Options.tsx';
import { watchScrollers } from '../document/watch.ts';
import { InlineAlert } from '../inline-alert/InlineAlert.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { codeOf, textOf, textOr, visible } from '../text.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { diffLines, sideBySide, stretches, type DiffLine, type LineDiff, type LineKind, type Pair } from './diff.ts';

/** One file in two versions, or the part of it that changed. */
export interface ComparedFile {
  path: string | null | undefined;
  /** The text before. `null`: there was no such file. Anything else that is no text could not be read. */
  before: string | null | undefined;
  /** The text after. `null`: the file goes away. */
  after: string | null | undefined;
  /** The path it had before, where it was renamed. */
  from?: string | null;
  /** The number of the first line, where the texts are only a part of the file. */
  firstLine?: number;
  /** The file itself has changed since this was written. A text replaces the sentence that says so. */
  stale?: boolean | string;
  /** The texts are not the whole change. A text replaces the sentence that says so. */
  cut?: boolean | string;
  /** Why its lines can't be shown: "A picture has no lines to compare." It takes the place of the lines. */
  fault?: string | null;
}

export type CompareLayout = 'unified' | 'split';
export const COMPARE_LAYOUTS: readonly CompareLayout[] = ['unified', 'split'];

export interface CompareFilesProps {
  /** `undefined`: they are being fetched. `null`, or a `reason` without files: they could not be read. */
  files: readonly ComparedFile[] | null | undefined;
  /** Why the files could not be read, and what to do. */
  reason?: string | null;
  /** Fetches them again. */
  onRetry?: () => void;
  /** Controlled: which file shows, from 0. One that is not there gives way to the first. */
  file?: number;
  /** Uncontrolled: the file at first. */
  defaultFile?: number;
  onFileChange?: (file: number) => void;
  /** Controlled. In a place narrower than 640px the lines are always unified. */
  layout?: CompareLayout;
  defaultLayout?: CompareLayout;
  onLayoutChange?: (layout: CompareLayout) => void;
  /** What the two versions are called. By default "Before" and "After". */
  sides?: readonly [before: string, after: string];
  className?: string;
}

const UNREADABLE = 'This file could not be read.';
const STALE = 'This file has changed since this comparison was made. Compare it again before you decide.';
const CUT = 'This change is too long to show in full. Some of its lines are missing here.';
const LAYOUTS = [{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }];
const SIGN = { removed: '−', added: '+' };
const WORD = { removed: 'Removed', added: 'Added' };
/** Rows drawn at once. More would hold up the page. */
const PAGE = 6_000;

/** What happened to a file, in one word, where it was not simply changed. */
function changeOf({ path, from, before, after }: ComparedFile): '' | 'added' | 'removed' | 'renamed' {
  if (typeof after === 'string' && before === null) return 'added';
  if (typeof before === 'string' && after === null) return 'removed';
  return textOf(from) && textOf(from) !== textOf(path) ? 'renamed' : '';
}
const faultOf = ({ before, after, fault }: ComparedFile): string =>
  textOf(fault) || ((typeof before === 'string' || before === null) && (typeof after === 'string' || after === null) && !(before === null && after === null) ? '' : UNREADABLE);
const nameOf = (file: ComparedFile): string => textOr(file.path, 'Unnamed file');

/** What to say where the lines alone would leave a question. */
function noteOf({ before, after }: ComparedFile, { added, removed, lines, exact, ends }: LineDiff): string {
  if (before === after) return 'The text of this file is the same.';
  if (!lines.length) return 'This file is empty.';
  return [
    exact ? '' : 'Too much has changed to compare line by line: all old lines are shown as removed, then all new ones as added.',
    exact && !(added + removed) ? 'No text differs.' : '',
    ends.count ? `Line ends change on ${ends.count === 1 ? '1 line that looks' : `${ends.count} lines that look`} the same: ${ends.changes.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

/** The differences of all files. One is worked out again only when a text of it changes, not with every drawing of the page. */
function useDiffs(files: readonly ComparedFile[]): (LineDiff | null)[] {
  const [known] = useState(() => new Map<number, { before: string; after: string; first: number; diff: LineDiff }>());
  return files.map((file, i) => {
    if (faultOf(file)) return null;
    const [before, after, first] = [file.before ?? '', file.after ?? '', file.firstLine ?? 1];
    let last = known.get(i);
    if (last?.before !== before || last.after !== after || last.first !== first) known.set(i, last = { before, after, first, diff: diffLines(before, after, first) });
    return last.diff;
  });
}

/** Whether the box is too narrow for two texts side by side. */
function useNarrow(box: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!box.current) return undefined;
    const fit = () => { if (box.current?.clientWidth) setNarrow(box.current.clientWidth < 640); };
    const sizes = new ResizeObserver(fit);
    fit();
    sizes.observe(box.current);
    return () => sizes.disconnect();
  }, [box]);
  return narrow;
}

/** What can't be seen shows as its code: a change must not hide from the one who approves it. */
const shownText = (text: string) => text.replace(/[^\t]+/g, visible);
/** On a line that changed, so do spaces that are not the usual one. */
const changedText = (text: string) => shownText(text).replace(/(?! )\p{Zs}/gu, codeOf);

function Line({ line, side }: { line: DiffLine | null; side?: 'before' | 'after' }): ReactElement {
  if (!line) return <div data-part="line" data-kind="none" />;
  return (
    <div data-part="line" data-kind={line.kind}>
      <span data-part="number">{line[side ?? 'after'] ?? line.before}</span>
      {/* The sign is a drawing with a name, so it is read out and not copied with the text. */}
      {line.kind === 'same' ? <span data-part="sign" /> : <span data-part="sign" role="img" aria-label={WORD[line.kind]}>{SIGN[line.kind]}</span>}
      <span data-part="text">{line.kind === 'same' ? shownText(line.text) : changedText(line.text)}</span>
    </div>
  );
}

const kindOf = (row: DiffLine | Pair): LineKind => ('kind' in row ? row.kind : row[0]?.kind === 'same' ? 'same' : 'added');

/** The lines of one file. Long stretches without a change are folded away behind a button. */
const Lines = memo(function Lines({ diff, split, name }: { diff: LineDiff; split: boolean; name: string }): ReactElement {
  const rows: readonly (DiffLine | Pair)[] = useMemo(() => (split ? sideBySide(diff.lines) : diff.lines), [diff, split]);
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const [room, setRoom] = useState(PAGE);
  const parts = useMemo(() => stretches(rows.map((row) => kindOf(row) !== 'same'), opened), [rows, opened]);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  useLayoutEffect(() => (box.current ? watchScrollers([box.current]) : undefined), []);
  // Where a fold was opened, reading goes on with its first line.
  const focus = useLostFocus(() => box.current?.querySelector<HTMLElement>(`[data-from="${last.current}"]`));

  const more = (from: number, words: string, press: () => void) => (
    <div key={`fold ${from}`} data-part="fold">
      <Button variant="quiet" onClick={(e) => { refuseSecondPress(e.nativeEvent); last.current = from; press(); }}>{words}</Button>
    </div>
  );
  const drawn: ReactNode[] = [];
  let left = room;
  for (const { from, to, folded } of parts) {
    if (left <= 0) {
      const rest = rows.length - from;
      drawn.push(more(from, rest > PAGE ? `Show the next ${PAGE} of ${rest} lines` : `Show the last ${rest} lines`, () => setRoom(room + PAGE)));
      break;
    }
    if (folded) { drawn.push(more(from, `Show ${to - from} unchanged lines`, () => setOpened(new Set(opened).add(from)))); continue; }
    left -= to - from;
    drawn.push(
      <div key={from} data-part="block" data-from={from} className="dodd-focus" tabIndex={-1} style={{ containIntrinsicBlockSize: `auto ${(to - from) * 24}px` }}>
        {rows.slice(from, to).map((row, i) => ('kind' in row
          ? <Line key={i} line={row} />
          : <div key={i} data-part="pair"><Line line={row[0]} side="before" /><Line line={row[1]} side="after" /></div>))}
      </div>,
    );
  }
  const highest = diff.lines.reduce((most, line) => Math.max(most, line.before ?? 0, line.after ?? 0), 0);
  return (
    <div ref={box} {...focus} className="dodd-focus" data-part="lines" role="group" aria-label={`Lines of ${name}`} dir="ltr" style={{ '--_digits': String(highest).length, '--_rows': Math.min(rows.length, 5) } as object}>
      <div>{drawn}</div>
    </div>
  );
});

function Count({ kind, count }: { kind: 'added' | 'removed'; count: number }): ReactElement {
  return <span data-part="count" data-kind={count ? kind : undefined} role="img" aria-label={`${count} line${count === 1 ? '' : 's'} ${kind}`}>{`${SIGN[kind]}${count}`}</span>;
}

function FileName({ file, diff }: { file: ComparedFile; diff: LineDiff | null }): ReactElement {
  const change = changeOf(file);
  const warnings = [file.stale ? 'out of date' : '', file.cut && diff ? 'cut off' : ''].filter(Boolean).join(', ');
  return (
    <>
      <span data-part="name" dir="ltr">{nameOf(file)}</span>
      <span data-part="counts">
        {change ? <span data-part="change" data-kind={change}>{change}</span> : null}
        {diff ? <>{change === 'removed' ? null : <Count kind="added" count={diff.added} />}{change === 'added' ? null : <Count kind="removed" count={diff.removed} />}</> : <span data-part="change">not shown</span>}
        {warnings ? <span data-part="warning">{warnings}</span> : null}
      </span>
    </>
  );
}

/** Compare files: what changed in each file, line by line. Style it with `compare-files.css`, `button.css`, `inline-alert.css`, `disclosure.css` and `focus.css`. */
export function CompareFiles({ files, reason, onRetry, file, defaultFile = 0, onFileChange, layout, defaultLayout = 'unified', onLayoutChange, sides = ['Before', 'After'], className }: CompareFilesProps): ReactElement {
  const root = useRef<HTMLElement>(null);
  const narrow = useNarrow(root);
  const [ownFile, setOwnFile] = useState(defaultFile);
  const [ownLayout, setOwnLayout] = useState(defaultLayout);
  const known = files ?? [];
  const diffs = useDiffs(known);
  const at = known[file ?? ownFile] ? (file ?? ownFile) : 0;
  const shown = known[at] as ComparedFile | undefined;
  const diff = diffs[at];
  const split = (layout ?? ownLayout) === 'split' && !narrow;
  const choose = (next: number) => {
    if (next === at) return;
    setOwnFile(next);
    onFileChange?.(next);
  };
  const changeLayout = (next: string) => {
    setOwnLayout(next as CompareLayout);
    onLayoutChange?.(next as CompareLayout);
  };

  const unread = !files && (files === null || Boolean(textOf(reason)));
  const words = shown ? '' : files ? 'There is nothing to compare.' : unread ? 'The changed files could not be read.' : 'Fetching the changed files…';
  const stale = known.filter((f) => f.stale).length;

  let content: ReactNode = null;
  if (shown) {
    const name = nameOf(shown);
    content = (
      <div data-part="body" data-list={known.length > 1 || undefined}>
        {known.length > 1 ? (
          <ul data-part="files" role="list" aria-label="Changed files">
            {known.map((f, i) => (
              <li key={i}>
                <button type="button" className="dodd-focus" data-part="file" aria-current={i === at ? 'true' : undefined} onClick={() => choose(i)}><FileName file={f} diff={diffs[i]} /></button>
              </li>
            ))}
          </ul>
        ) : null}
        <div data-part="pane">
          <div data-part="path">{known.length > 1 ? <span data-part="name" dir="ltr">{name}</span> : <FileName file={shown} diff={diff} />}</div>
          {changeOf(shown) === 'renamed' ? <p data-part="note">Renamed from <span dir="ltr">{textOf(shown.from)}</span></p> : null}
          {shown.stale || shown.cut ? (
            <div key={at} data-part="alerts">
              {shown.stale ? <InlineAlert tone="warning" text={textOr(shown.stale, STALE)} /> : null}
              {shown.cut ? <InlineAlert tone="warning" text={textOr(shown.cut, CUT)} /> : null}
            </div>
          ) : null}
          {diff && noteOf(shown, diff) ? <p data-part="note">{noteOf(shown, diff)}</p> : null}
          {split && diff?.lines.length ? <div data-part="sides"><span dir="auto">{textOr(sides[0], 'Before')}</span><span dir="auto">{textOr(sides[1], 'After')}</span></div> : null}
          {!diff ? <p data-part="none">{faultOf(shown)}</p> : diff.lines.length ? <Lines key={`${at} ${split}`} diff={diff} split={split} name={name} /> : null}
        </div>
      </div>
    );
  }
  return (
    <section ref={root} className={className ? `dodd-compare ${className}` : 'dodd-compare'} data-layout={split ? 'split' : 'unified'} aria-label="Compare files">
      <div data-part="header">
        <span data-part="total">{files ? `${known.length || 'No'} file${known.length === 1 ? '' : 's'} changed` : 'Changed files'}{stale ? <>, <span data-part="warning">{`${stale} out of date`}</span></> : null}</span>
        {diffs.some(Boolean) && !narrow ? (
          <Options component="CompareFiles" className="dodd-compare-layouts" option="dodd-compare-layout" aria-label="Layout" options={LAYOUTS} value={split ? 'split' : 'unified'} onValueChange={changeLayout} />
        ) : null}
      </div>
      {/* Always there, so that a change of it is announced. */}
      <div data-part="none" role="status">
        {words ? <span data-part="words">{words}</span> : null}
        {unread && textOf(reason) ? <span data-part="reason" dir="auto">{textOf(reason)}</span> : null}
      </div>
      {unread && onRetry ? <div data-part="retry"><Button onClick={(e) => { refuseSecondPress(e.nativeEvent); onRetry(); }}>Try again</Button></div> : null}
      {content}
    </section>
  );
}
