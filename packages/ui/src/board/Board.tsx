'use client';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithRef, type ElementType, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react';
import { Icon } from '../icons/Icon.tsx';
import { isKeyPress } from '../is-key-press.ts';
import { Key } from '../key/Key.tsx';
import type { HeadingLevel } from '../section-header/tree.ts';
import { textOf, textOr } from '../text.ts';

export interface BoardColumn {
  id: string;
  label: string;
  /** Which of them it shows, when not all: "last 14 days". */
  note?: string;
  /** What stands there without a card. "Nothing here" without one. */
  empty?: string;
}

export interface BoardCard {
  id: string;
  /** The id of its column. A card of a column that is not there is not drawn. */
  column: string;
  recordKey?: string | number | null;
  title: string;
  href: string;
  /** More props for the link of the title: `onClick`, `prefetch`. */
  linkProps?: Omit<ComponentPropsWithRef<'a'>, 'href' | 'children' | 'className'> & Record<string, unknown>;
  selected?: boolean;
  /** Why it can't be moved: "Read-only". It then has a lock in the place of the handle. */
  fixed?: string;
  /** Under the title: its owner, when it is due. Text and marks only, the whole card is a link. */
  foot?: ReactNode;
  /** What became of a move: "Changed elsewhere". */
  state?: ReactNode;
}

export interface BoardProps {
  /** Names it, for assistive technology: "Tasks by status". */
  label: string;
  columns: readonly BoardColumn[];
  /** In the order in which they stand in their column. */
  cards: readonly BoardCard[];
  /** A card was dropped on another column. The host gives back the cards with their new places; until then the card stands where it was. */
  onMove?: (id: string, column: string) => void;
  /** The host's router link, for the titles. */
  as?: ElementType;
  headingLevel?: HeadingLevel;
  className?: string;
}

/** So far the pointer goes before a press is a move, in px. */
const SLOP = 5;
/** So near to an edge the board scrolls on, and so far with every frame. */
const EDGE = 48;
const STEP = 14;

const CARD = "[data-part='card']";
const nameOf = (card: BoardCard) => textOr(card.recordKey, '') || textOr(card.title, 'Untitled');

/** What is written on a card. `ghost`: the copy under the pointer, which does nothing. */
function Inside({ card, as: Link = 'a', keys, lifted, movable, ghost = false }: { card: BoardCard; as?: ElementType; keys?: string; lifted?: boolean; movable: boolean; ghost?: boolean }): ReactElement {
  const name = nameOf(card);
  const title = textOr(card.title, 'Untitled');
  const fixed = textOf(card.fixed);
  return (
    <>
      <div data-part="top">
        <Key value={card.recordKey} />
        {fixed ? <span data-part="lock"><Icon name="lock" label={fixed} /></span> : movable ? (
          ghost ? <span data-part="handle"><Icon name="grip-vertical" /></span> : (
            <button type="button" className="dodd-focus" data-part="handle" aria-label={`Move ${name}`} aria-describedby={keys} aria-pressed={lifted}>
              <Icon name="grip-vertical" />
            </button>
          )
        ) : null}
      </div>
      {ghost ? <span data-part="title" dir="auto">{title}</span> : (
        <Link {...card.linkProps} href={card.href} draggable={false} className="dodd-focus" data-part="title" dir="auto" aria-current={card.selected ? 'true' : undefined}>{title}</Link>
      )}
      {card.foot ? <div data-part="foot">{card.foot}</div> : null}
      {card.state ? <div data-part="state">{card.state}</div> : null}
    </>
  );
}

/** Drawn again only when it changes itself: a board can hold hundreds. */
const Card = memo(function Card({ card, as, keys, held, movable }: { card: BoardCard; as?: ElementType; keys: string; held?: 'keys' | 'pointer'; movable: boolean }): ReactElement {
  return (
    <li data-part="card" data-card={card.id} data-movable={(movable && !card.fixed) || undefined} data-selected={card.selected || undefined} data-moving={held}>
      <Inside card={card} as={as} keys={keys} lifted={held === 'keys'} movable={movable} />
    </li>
  );
});

interface Held {
  id: string;
  /** The column it would go to; null where there is none under the pointer. */
  to: string | null;
  by: 'keys' | 'pointer';
}

/**
 * Board: cards in columns, one for each status. A card goes to another column by its handle, with a mouse also by the card itself, or with the
 * keys: Space lifts it, the arrow keys choose a column, Space drops it. It keeps nothing: a move goes to the host, which gives back the new
 * `cards`. Style it with `board.css`, `key.css` and `focus.css`.
 */
export function Board({ label, columns, cards, onMove, as, headingLevel: level = 2, className }: BoardProps): ReactElement {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [said, setSaid] = useState('');
  /** The card that was dropped, until the host has given it its new place. */
  const reveal = useRef<string | null>(null);
  const movable = Boolean(onMove);
  const Heading = `h${level}` as const;

  const cardOf = (cardId: string | null | undefined) => cards.find((c) => c.id === cardId);
  const elementOf = (cardId: string) => Array.from(scroller.current?.querySelectorAll<HTMLElement>(CARD) ?? []).find((el) => el.dataset.card === cardId);
  const at = (column: string) => columns.findIndex((c) => c.id === column);
  const place = (column: string) => `${textOr(columns[at(column)]?.label, 'Untitled')}, column ${at(column) + 1} of ${columns.length}`;

  // The lifted card is gone, such as deleted elsewhere.
  if (held && !cardOf(held.id)) setHeld(null);

  const cancel = (words = true) => {
    const card = cardOf(held?.id);
    if (card && words) setSaid(`${nameOf(card)} stays in ${place(card.column)}`);
    setHeld(null);
  };
  const drop = ({ id: cardId, to, by }: Held) => {
    const card = cardOf(cardId);
    if (!card || !to || to === card.column) return cancel(by === 'keys');
    setHeld(null);
    reveal.current = card.id;
    setSaid(`${nameOf(card)} is in ${place(to)}`);
    onMove?.(card.id, to);
  };

  // ---- Keys. A press without a pointer lifts and drops: Space, Enter, and the click that a screen reader sends in their place.
  const onClick = (e: MouseEvent) => {
    const handle = (e.target as Element).closest("[data-part='handle']");
    const card = cardOf(handle?.closest<HTMLElement>(CARD)?.dataset.card);
    if (!handle || !card || e.detail !== 0) return;
    if (held) return drop(held);
    setHeld({ id: card.id, to: card.column, by: 'keys' });
    setSaid(`${nameOf(card)} is lifted. It is in ${place(card.column)}`);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (held?.by !== 'keys' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') cancel();
    else {
      const now = at(held.to ?? '');
      const last = columns.length - 1;
      const next = { ArrowLeft: Math.max(0, now - 1), ArrowRight: Math.min(last, now + 1), Home: 0, End: last, ArrowUp: now, ArrowDown: now }[e.key];
      if (next === undefined) return;
      if (next !== now) {
        setHeld({ ...held, to: columns[next].id });
        setSaid(place(columns[next].id));
        scroller.current?.children[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
    e.preventDefault();
    e.stopPropagation();
  };

  // ---- The pointer. A mouse takes the card anywhere, a finger only by the handle: elsewhere it scrolls.
  // Moves and the release can come faster than the board is drawn, so what they need stands here and not in `held`.
  const press = useRef<{ card: string; pointer: number; finger: boolean; x: number; y: number; left: number; top: number; width: number; now: { x: number; y: number }; lifted?: { to: string | null } } | null>(null);
  const dragged = useRef(false);
  const onPointerDown = (e: PointerEvent) => {
    const el = (e.target as Element).closest<HTMLElement>(CARD);
    const card = cardOf(el?.dataset.card);
    if (press.current?.lifted) return; // a second finger
    dragged.current = false;
    if (!movable || !el || !card || textOf(card.fixed) || e.button !== 0 || held) return;
    if (e.pointerType !== 'mouse' && !(e.target as Element).closest("[data-part='handle']")) return;
    const box = el.getBoundingClientRect();
    press.current = { card: card.id, pointer: e.pointerId, finger: e.pointerType !== 'mouse', x: e.clientX, y: e.clientY, left: box.left, top: box.top, width: box.width, now: { x: e.clientX, y: e.clientY } };
  };
  const columnAt = ({ now: { x, y }, finger }: NonNullable<typeof press.current>) => {
    const board = scroller.current!.getBoundingClientRect();
    const beside = finger ? EDGE : 0;
    if (x < board.left - beside || x > board.right + beside || y < board.top - EDGE || y > board.bottom + EDGE) return null;
    // A finger at the edge of a phone is beside the board, and means the column that begins there.
    const inside = Math.min(Math.max(x, board.left + 1), board.right - 1);
    const over = Array.from(scroller.current!.children).findIndex((el) => { const r = el.getBoundingClientRect(); return inside >= r.left && inside <= r.right; });
    return columns[over]?.id ?? null;
  };
  /** The copy under the pointer moves without a new drawing of the board. */
  const follow = () => {
    const p = press.current;
    if (p && ghost.current) ghost.current.style.transform = `translate(${p.left + p.now.x - p.x}px, ${p.top + p.now.y - p.y}px)`;
  };
  /** Marks the column that the card is over now. */
  const over = () => {
    const p = press.current!;
    const to = columnAt(p);
    if (p.lifted?.to === to) return;
    p.lifted = { to };
    setHeld({ id: p.card, to, by: 'pointer' });
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = press.current;
    if (p?.pointer !== e.pointerId) return;
    if (!e.buttons) return onPointerEnd(e); // it was let go where the board can't hear it
    p.now = { x: e.clientX, y: e.clientY };
    if (!p.lifted) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < SLOP) return;
      dragged.current = true;
      scroller.current!.setPointerCapture(e.pointerId);
    }
    over();
    follow();
  };
  const onPointerEnd = (e: PointerEvent) => {
    const p = press.current;
    if (p?.pointer !== e.pointerId) return;
    // A finger belongs to the handle until the board takes it over. That the handle has lost it is no end.
    if (e.type === 'lostpointercapture' && e.target !== scroller.current) return;
    press.current = null;
    if (!p.lifted) return;
    p.now = { x: e.clientX, y: e.clientY };
    if (e.type === 'pointerup') drop({ id: p.card, to: columnAt(p), by: 'pointer' });
    else cancel(false);
  };

  const dragging = held?.by === 'pointer';
  useLayoutEffect(() => {
    if (ghost.current && !ghost.current.matches(':popover-open')) ghost.current.showPopover();
    follow();
  }, [dragging]);
  const latest = useRef({ over, cancel });
  useLayoutEffect(() => { latest.current = { over, cancel }; });
  useEffect(() => {
    if (!dragging) return;
    // Escape is for the card, not for what is open beside the board.
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      press.current = null;
      latest.current.cancel(false);
    };
    let frame = 0;
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      const [p, el] = [press.current, scroller.current];
      if (!p || !el) return;
      const box = el.getBoundingClientRect();
      const was = el.scrollLeft;
      if (p.now.x > box.right - EDGE) el.scrollLeft += STEP;
      else if (p.now.x < box.left + EDGE) el.scrollLeft -= STEP;
      if (el.scrollLeft !== was) latest.current.over();
    };
    frame = requestAnimationFrame(scroll);
    window.addEventListener('keydown', onEscape, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onEscape, true);
    };
  }, [dragging]);

  // ---- After a move the card stands in another list: it comes into view, and what had the focus on it has it again.
  const focused = useRef<{ card: string; part: string; el: Element } | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    if (was && !was.el.isConnected) {
      focused.current = null;
      const now = document.activeElement;
      if (!now || now === document.body) elementOf(was.card)?.querySelector<HTMLElement>(`[data-part='${was.part}']`)?.focus({ preventScroll: true });
    }
    const moved = reveal.current;
    if (!moved) return;
    const el = elementOf(moved);
    if (!el || el.closest<HTMLElement>("[data-part='column']")?.dataset.column !== cardOf(moved)?.column) return;
    reveal.current = null;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [cards]); // eslint-disable-line react-hooks/exhaustive-deps -- when the host gives back the cards
  const onFocus = (e: FocusEvent) => {
    const card = e.target.closest<HTMLElement>(CARD)?.dataset.card;
    focused.current = card ? { card, part: (e.target as HTMLElement).dataset.part ?? 'title', el: e.target } : null;
  };
  const onBlur = () => {
    focused.current = null;
    if (held?.by === 'keys') cancel(false);
  };

  const open = cards.find((c) => c.selected)?.id;
  useLayoutEffect(() => {
    if (open) elementOf(open)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- when it opens, not when the cards around it change

  // Says at each side whether there are more columns: for the host's styles, without a new drawing.
  useEffect(() => {
    const el = scroller.current!;
    const measure = () => {
      root.current?.toggleAttribute('data-more-before', el.scrollLeft > 1);
      root.current?.toggleAttribute('data-more-after', el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    const size = new ResizeObserver(measure);
    size.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      size.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [columns.length]);

  const copy = dragging ? cardOf(held.id) : undefined;
  return (
    <div ref={root} className={className ? `dodd-board ${className}` : 'dodd-board'} role="group" aria-label={textOr(label, 'Board')} data-dragging={dragging || undefined}>
      <div
        ref={scroller}
        data-part="columns"
        onClick={onClick}
        // The click at the end of a move opens nothing.
        onClickCapture={(e) => { if (dragged.current && !isKeyPress(e.nativeEvent)) { dragged.current = false; e.preventDefault(); e.stopPropagation(); } }}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
      >
        {columns.map((column, i) => {
          const own = cards.filter((c) => c.column === column.id);
          const note = textOf(column.note);
          return (
            <div key={column.id} role="group" data-part="column" data-column={column.id} aria-labelledby={`${id}-${i}`} data-drop={(held?.to === column.id && cardOf(held.id)?.column !== column.id) || undefined}>
              <div data-part="head">
                <Heading id={`${id}-${i}`} data-part="name" dir="auto">{textOr(column.label, 'Untitled')}</Heading>
                {note ? <span data-part="note">{note}</span> : null}
                <span data-part="count">{own.length}</span>
              </div>
              {own.length ? (
                <ul data-part="cards">
                  {own.map((card) => <Card key={card.id} card={card} as={as} keys={`${id}-keys`} held={held?.id === card.id ? held.by : undefined} movable={movable} />)}
                </ul>
              ) : <p data-part="empty">{textOr(column.empty, 'Nothing here')}</p>}
            </div>
          );
        })}
      </div>
      {copy ? <div ref={ghost} popover="manual" data-part="ghost" aria-hidden="true" style={{ width: press.current?.width }}><Inside card={copy} movable ghost /></div> : null}
      {movable ? <span id={`${id}-keys`} hidden>Space lifts it. Then the left and right arrow keys choose a column, Space drops it there, and Escape leaves it where it was.</span> : null}
      <span data-part="spoken" role="status">{said}</span>
    </div>
  );
}
