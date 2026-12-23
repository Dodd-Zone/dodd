'use client';
import { Fragment, memo, useDeferredValue, useLayoutEffect, useMemo, useRef, useState, type ElementType, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { Button } from '../button/Button.tsx';
import { CodeBlock } from '../code-block/CodeBlock.tsx';
import type { CopyEvents } from '../copy/use-copy.ts';
import { watchScrollers } from '../document/watch.ts';
import { Icon } from '../icons/Icon.tsx';
import { KeepPlace } from '../keep-place.ts';
import { el } from '../markup.ts';
import { toReact } from '../react.ts';
import { SearchField } from '../search-field/SearchField.tsx';
import { refuseSecondPress } from '../second-press.ts';
import { glyphTree } from '../status/glyphs.ts';
import { countOf, textOf, textOr } from '../text.ts';
import { isSafeHref } from '../text-link/tree.ts';
import { useFollowEnd } from '../use-follow-end.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { callTexts, many, prepareAll, toolWords, type Prepared, type TranscriptEntry } from './entries.ts';
import { cutAt, finder, hitsIn, MOST_HITS } from './words.ts';

export type { ToolCall, TranscriptEntry } from './entries.ts';

export interface TranscriptProps extends Pick<CopyEvents, 'write'> {
  /** Names it, for assistive technology: the title of the session. Give another session another `key`, so that it starts fresh. */
  label: string;
  /** Oldest first, and one that changed as a new object. `undefined`: they are being read for the first time. `null`, or a `reason` without entries: they can't be shown. */
  entries: readonly TranscriptEntry[] | null | undefined;
  /** The session goes on: the end stays in sight while the reader is there. */
  live?: boolean;
  /** With `null` for `entries`: the session is not there any more, so there is nothing to try again. */
  gone?: boolean;
  /** Why it, or a part of it, can't be shown, and what to do. Beside entries it stands above them. */
  reason?: string | null;
  onRetry?: () => void;
  /** Controlled: the words that are searched, such as those of a search that led here. */
  query?: string;
  defaultQuery?: string;
  onQueryChange?: (query: string) => void;
  /** Renders the links, such as a router's. */
  link?: ElementType;
  className?: string;
}

/** Fewer entries than this need no way to jump to the end. */
const MANY = 20;
const WHO = { me: 'Me', agent: 'Agent' };
const STATE = { failed: 'Failed', refused: 'Refused' };

interface EntryProps extends Pick<TranscriptProps, 'link' | 'write'> {
  one: Prepared;
  find: RegExp | null;
  /** The number of its first hit, and of the one the reader is at if that is in here. */
  first: number;
  now: number;
  /** Changes each time a press or other words lead to a hit in here; '' while the reader is elsewhere. */
  visit: string;
  /** After its fold was opened or closed. */
  onFold: () => void;
}

const Entry = memo(function Entry({ one: { entry, pieces }, find, first, now, visit, onFold, link: Link = 'a', write }: EntryProps): ReactElement {
  // What the reader chose for the fold holds until the search leads into it again.
  const [{ chosen, last }, setFold] = useState<{ chosen?: boolean; last: string }>({ last: visit });
  if (last !== visit) setFold({ chosen: visit ? undefined : chosen, last: visit });
  const open = entry.kind === 'tools' && (chosen ?? now >= 0);
  const drawnOpen = useRef(open);
  useLayoutEffect(() => {
    if (drawnOpen.current === open) return;
    drawnOpen.current = open;
    onFold();
  }, [open, onFold]);
  // Counts the hits while they are drawn, so every text has to be drawn here and in the order of the page, not later by a component.
  let hit = first;
  const next = () => { const at = hit; hit += 1; return at < MOST_HITS ? { 'data-hit': at, 'data-now': at === now ? '' : undefined } : null; };
  const marked = (text: string): ReactNode => cutAt(text, find).map((part, i) => {
    if (i % 2 === 0) return part;
    const props = next();
    return props ? <mark key={i} {...props}>{part}</mark> : part;
  });
  const drawn = (line: string) => cutAt(line, find).map((part, i) => {
    const props = i % 2 ? next() : null;
    return props ? el('mark', [['data-hit', String(props['data-hit'])], ...(props['data-now'] === '' ? [['data-now', ''] as const] : [])], part) : el('span', [], part);
  });

  if (entry.kind === 'gap') {
    const count = countOf(entry.count);
    return <li data-part="entry" data-kind="gap">{count === undefined ? 'Some messages are not shown' : `${many(count, 'message')} ${count === 1 ? 'is' : 'are'} not shown`}</li>;
  }
  const time = 'time' in entry && textOf(entry.time) ? <span data-part="time">{textOf(entry.time)}</span> : null;
  if (entry.kind === 'event') {
    const inside = <><span data-part="glyph" aria-hidden="true">{toReact(glyphTree(entry.status ?? 'running'))}</span><span data-part="words" dir="auto">{textOf(entry.text) ? marked(textOf(entry.text)) : 'Something happened'}</span></>;
    const goes = isSafeHref(entry.href) && entry.href !== '';
    return (
      <li data-part="entry" data-kind="event" data-status={entry.status}>
        {goes ? <Link className="dodd-focus" data-part="link" href={entry.href}>{inside}<Icon name="chevron-right" /></Link> : <span data-part="fact">{inside}</span>}
        {time}
      </li>
    );
  }
  if (entry.kind === 'tools') {
    const failed = entry.calls.filter((call) => call.state === 'failed').length;
    const refused = entry.calls.filter((call) => call.state === 'refused').length;
    const omitted = countOf(entry.omitted) ?? 0;
    return (
      <li data-part="entry" data-kind="tools">
        <button type="button" className="dodd-focus" data-part="fold" aria-expanded={open} onClick={() => setFold({ chosen: !open, last: visit })}>
          <span data-part="words" dir="auto">{marked(toolWords(entry))}</span>
          {failed ? <span data-part="failed">{`${failed} failed`}</span> : null}
          {refused ? <span data-part="refused">{`${refused} refused`}</span> : null}
          <Icon name="chevron-right" />
        </button>
        {open ? (
          <ul data-part="calls" role="list">
            {entry.calls.map((call, i) => {
              const [name, input, result] = callTexts(call);
              return (
                <li key={i} data-state={call.state}>
                  <span data-part="tool" dir="auto">{marked(name)}</span>
                  {input ? <span data-part="input" dir="auto">{marked(input)}</span> : null}
                  {call.state === 'failed' || call.state === 'refused' ? <span data-part="state">{STATE[call.state]}</span> : null}
                  {result ? <span data-part="result" dir="auto">{marked(result)}</span> : null}
                </li>
              );
            })}
            {omitted ? <li data-part="more">{`${many(omitted, 'more call')} ${omitted === 1 ? 'is' : 'are'} not shown`}</li> : null}
          </ul>
        ) : null}
      </li>
    );
  }
  // Prose and the words of code in it stand in one paragraph, a fence in a box of its own.
  const blocks: ReactNode[] = [];
  let line: ReactNode[] = [];
  const endLine = () => { if (line.length) blocks.push(<p key={blocks.length} data-part="text" dir="auto">{line}</p>); line = []; };
  pieces.forEach((piece, i) => {
    if (piece.kind === 'code') {
      endLine();
      const lines = find ? piece.text.split('\n').map(drawn) : null;
      blocks.push(<CodeBlock key={blocks.length} code={piece.text} name={piece.name} write={write} draw={lines ? (_, at) => lines[at] : undefined} />);
    } else line.push(piece.kind === 'word' ? <code key={i}>{marked(piece.text)}</code> : <Fragment key={i}>{marked(piece.text)}</Fragment>);
  });
  endLine();
  return (
    <li data-part="entry" data-kind="message" data-from={entry.from}>
      <div data-part="who"><span data-part="name" dir="auto">{textOr(entry.name, WHO[entry.from] ?? 'Unknown')}</span>{time}</div>
      {blocks.length ? blocks : <p data-part="missing">{typeof entry.text === 'string' ? 'This message has no text.' : 'This message could not be read.'}</p>}
      {entry.cut ? <p data-part="missing">The rest of this message is not shown.</p> : null}
    </li>
  );
});

/** Whether a hit can be seen on the page, below the bar of the search. */
function inSight(mark: Element | null | undefined, header: Element | null): boolean {
  if (!mark || !header) return false;
  const { top, bottom } = mark.getBoundingClientRect();
  return top >= header.getBoundingClientRect().bottom && bottom <= window.innerHeight;
}

/** The hit the reader is at. It stays with its entry (`key`) and its place in it (`nth`); its number `at` counts only when that entry is gone. */
interface Hit { of: string; byPress: number; at: number; key?: string; nth: number }

/** Transcript: what was said and done in a session, with a search in it. Style it with `transcript.css`, `code-block.css`, `search-field.css`, `text-field.css`, `button.css`, `copy.css`, `tooltip.css` and `focus.css`. */
export function Transcript({ label, entries, live = false, gone = false, reason, onRetry, query, defaultQuery = '', onQueryChange, link, write, className }: TranscriptProps): ReactElement {
  const [typed, setTyped] = useState(defaultQuery);
  const words = query ?? typed;
  // The marks may come a moment after the letter that asks for them.
  const sought = useDeferredValue(words);
  const find = useMemo(() => finder(sought), [sought]);
  const before = useRef<Prepared[]>([]);
  const prepared = useMemo(() => (before.current = prepareAll(entries ?? [], before.current)), [entries]);
  const { firsts, total } = useMemo(() => {
    let count = 0;
    const starts = prepared.map(({ texts }) => { const first = count; if (find) for (const text of texts) count += hitsIn(text, find); return first; });
    return { firsts: [...starts, count], total: Math.min(count, MOST_HITS) };
  }, [prepared, find]);

  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const hitAt = (at: number, byPress: number): Hit => {
    const i = firsts.findIndex((first) => first > at) - 1;
    return { of: sought, byPress, at, key: prepared[i].key, nth: at - firsts[i] };
  };
  const [held, setHeld] = useState<Hit>({ of: sought, byPress: 0, at: 0, nth: 0 });
  // Other words begin again at their first hit.
  let hit = held.of === sought ? held : { of: sought, byPress: 0, at: 0, nth: 0 };
  if (total) {
    const i = prepared.findIndex(({ key }) => key === hit.key);
    const own = i < 0 ? 0 : firsts[i + 1] - firsts[i];
    hit = hitAt(Math.min(own ? firsts[i] + Math.min(hit.nth, own - 1) : hit.at, total - 1), hit.byPress);
  }
  if (hit.of !== held.of || hit.at !== held.at || hit.key !== held.key || hit.nth !== held.nth) setHeld(hit);
  const at = total ? hit.at : -1;
  const go = (by: number) => {
    if (!total) return;
    // While somebody types, the page stays: where the first hit is out of sight, the first press leads to it and not past it.
    const unseen = by > 0 && !hit.byPress && !inSight(list.current?.querySelector('mark[data-now]'), header.current);
    setHeld(hitAt(unseen ? at : (at + by + total) % total, hit.byPress + 1));
  };
  const some = prepared.length > 0;
  const [, measure] = useFollowEnd(box, entries, live && at < 0);
  useLayoutEffect(() => (some && box.current ? watchScrollers([box.current]) : undefined), [some]);
  useLayoutEffect(() => {
    const [mark, room] = [list.current?.querySelector('mark[data-now]'), box.current];
    if (!mark || !room) return;
    const [m, r] = [mark.getBoundingClientRect(), room.getBoundingClientRect()];
    if (m.top < r.top || m.bottom > r.bottom) room.scrollTop += m.top - r.top - room.clientHeight / 2;
  }, [at < 0, hit.byPress, sought, some]);
  // The page moves only for a press, not because the words were there from the start or the session went on.
  useLayoutEffect(() => {
    if (hit.byPress) list.current?.querySelector('mark[data-now]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [hit.byPress]);
  // "Try again" goes away while it is read again, and an entry can too: focus stays in the session.
  const section = useRef<HTMLElement>(null);
  const keepFocus = useLostFocus(() => section.current);

  const change = (next: string) => { setTyped(next); onQueryChange?.(next); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    go(e.shiftKey ? -1 : 1);
  };
  const toEnd = () => {
    list.current?.lastElementChild?.scrollIntoView({ block: 'end' });
    // What stands under the last entry belongs to the end too.
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  };
  const count = !find ? '' : total === 0 ? 'No matches' : `${at + 1} of ${firsts.at(-1)! > MOST_HITS ? `the first ${MOST_HITS}` : total}`;

  const name = textOr(label, 'Transcript');
  const unread = entries === null || (!some && Boolean(textOf(reason)));
  const inPart = some && Boolean(textOf(reason));
  const [title, why] = entries === undefined && !unread ? ['Reading the session…', ''] : unread
    ? gone ? ['This session is gone', 'Its transcript was deleted, or it is on another machine.'] : ['Transcript unavailable', 'It could not be read.']
    : some ? ['', ''] : [live ? 'Nothing was said yet.' : 'Nothing was said in this session.', ''];
  return (
    <section ref={section} className={className ? `dodd-transcript dodd-focus ${className}` : 'dodd-transcript dodd-focus'} aria-label={name} tabIndex={-1} {...keepFocus}>
      {some ? (
        <div ref={header} data-part="header" role="search">
          <SearchField label="Search this session" value={words} onChange={(e) => change(e.target.value)} onKeyDown={onKeyDown} />
          <span data-part="hits">
            <span data-part="count" role="status">{count ? <><span data-part="query" dir="auto">{sought.trim()}</span>{` · ${count}`}</> : null}</span>
            {find ? (
              <>
                <Button className="dodd-transcript-previous" icon="chevron-down" label="Previous match" onClick={() => go(-1)} />
                <Button icon="chevron-down" label="Next match" onClick={() => go(1)} />
              </>
            ) : prepared.length >= MANY ? <Button variant="quiet" onClick={toEnd}>Jump to the end</Button> : null}
          </span>
        </div>
      ) : null}
      {/* Always there, so that a change of it is announced. */}
      <div data-part="none" data-beside={inPart || undefined} role="status">
        {title ? <span data-part="title">{title}</span> : null}
        {unread || inPart ? <span data-part="reason" dir="auto">{textOr(reason, why)}</span> : null}
      </div>
      {(inPart || (unread && !gone)) && onRetry ? <div data-part="retry" data-beside={inPart || undefined}><Button onClick={(e) => { refuseSecondPress(e.nativeEvent); onRetry(); }}>Try again</Button></div> : null}
      {some ? (
        <div ref={box} onScroll={measure} className="dodd-focus" data-part="messages" role="group" aria-label={`${name}, messages`}>
          <KeepPlace box={box} items='[data-part="entry"]'>
            <ol ref={list} role="list">
              {prepared.map((one, i) => {
                const own = firsts[i] < firsts[i + 1];
                const here = own && at >= firsts[i] && at < firsts[i + 1];
                return <Entry key={one.key} one={one} find={own ? find : null} first={own ? firsts[i] : 0} now={here ? at : -1} visit={here ? `${hit.byPress} ${sought}` : ''} onFold={measure} link={link} write={write} />;
              })}
            </ol>
          </KeepPlace>
          {live ? <p data-part="live"><span data-part="glyph" aria-hidden="true">{toReact(glyphTree('running'))}</span>Working now</p> : null}
        </div>
      ) : null}
    </section>
  );
}
