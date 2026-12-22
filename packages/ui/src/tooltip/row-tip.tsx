'use client';
// A tip for a text in a row. The row's link is stretched over that text, so the row is watched and the text under the pointer is looked
// up. The link stays on top, so every press is still its own. The tip comes right after its text, as `tipTree` asks.
import { useCallback, useEffect, useId, useRef, type ReactElement } from 'react';
import { toReact } from '../react.ts';
import { showAt } from './place.ts';
import { tipTree } from './tip.ts';

/** With the keyboard on a row only one tip can show: the time's, and without a time the bar's. */
type Kind = 'time' | 'bar';

const titleOf = (row: Element) => row.querySelector(':scope > [data-part="main"] > [data-part="title"]');

/** One tip on the whole page, so that two never cover each other. */
let shown: { tip: HTMLElement; off: () => void } | null = null;

function hide(): void {
  shown?.off();
  shown = null;
}

function show(tip: HTMLElement): void {
  if (shown?.tip === tip) return;
  hide();
  const unplace = showAt(tip, tip.previousElementSibling!, { align: 'start' });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // This Escape was for the tip: a panel or dialog around the list stays open, and the next one is theirs.
    e.preventDefault();
    e.stopPropagation();
    hide();
  };
  const stop = new AbortController();
  document.addEventListener('keydown', onKey, { capture: true, signal: stop.signal });
  document.addEventListener('pointerdown', hide, { capture: true, signal: stop.signal });
  shown = { tip, off: () => { stop.abort(); unplace(); } };
}

/** The listeners of one row, for all of its tips. Returns the way to take them off. */
function watch(row: HTMLElement): () => void {
  /** The tip whose text the pointer is on. Nothing is done until that changes, so a tip that Escape or a press hid stays away. */
  let over: HTMLElement | null = null;
  const keyboard = () => (titleOf(row)?.matches(':focus-visible') ? (row.querySelector<HTMLElement>('[data-row-tip="time"]') ?? row.querySelector<HTMLElement>('[data-row-tip]')) : null);
  const hideOwn = () => {
    if (shown && row.contains(shown.tip)) hide();
  };
  const point = (tip: HTMLElement | null) => {
    if (tip === over) return;
    over = tip;
    const next = tip ?? keyboard();
    if (next) show(next);
    else hideOwn();
  };
  const onMove = (e: PointerEvent) => {
    // A finger and a pen open the record, which shows the exact time.
    if (e.pointerType !== 'mouse') return;
    const target = e.target as Node;
    const title = titleOf(row);
    let hits: Element[] | undefined;
    // On the text itself, or on the link that lies over it. A control keeps its pointer to itself, also a bar that is a link.
    const under = (text: Element) => !text.matches('a') && (text.contains(target) || (target === title && (hits ??= document.elementsFromPoint(e.clientX, e.clientY)).includes(text)));
    point([...row.querySelectorAll<HTMLElement>('[data-row-tip]')].find((tip) => under(tip.previousElementSibling!)) ?? null);
  };
  const onFocus = (e: FocusEvent) => {
    const tip = e.target === titleOf(row) ? keyboard() : null;
    if (tip) show(tip);
  };
  const onBlur = (e: FocusEvent) => {
    if (e.target === titleOf(row)) hideOwn();
  };
  const stop = new AbortController();
  row.addEventListener('pointermove', onMove, { signal: stop.signal });
  row.addEventListener('pointerleave', () => point(null), { signal: stop.signal });
  row.addEventListener('focusin', onFocus, { signal: stop.signal });
  row.addEventListener('focusout', onBlur, { signal: stop.signal });
  return () => stop.abort();
}

const rows = new WeakMap<Element, { tips: number; off: () => void }>();

/** Has the row of a tip watched, once for all of its tips. */
function join(tip: HTMLElement): (() => void) | undefined {
  const row = tip.closest<HTMLElement>('.dodd-row');
  if (!row) return undefined;
  // Tells tooltip.css that the script shows the tip.
  tip.parentElement?.setAttribute('data-js', '');
  const entry = rows.get(row) ?? { tips: 0, off: watch(row) };
  rows.set(row, entry);
  entry.tips += 1;
  return () => {
    if (shown?.tip === tip) hide();
    entry.tips -= 1;
    if (entry.tips) return;
    entry.off();
    rows.delete(row);
  };
}

/** Props for the tip of a text in a row. A time's tip is also the description of the row's link, and not part of its name. */
export function useRowTip(kind: Kind) {
  const id = useId();
  const node = useRef<HTMLElement | null>(null);
  const ref = useCallback((tip: HTMLElement | null) => {
    if (!tip) return;
    node.current = tip;
    const leave = join(tip);
    return () => {
      leave?.();
      node.current = null;
    };
  }, []);
  // After every render: the row may have drawn its link anew, or the host given it a description of its own.
  useEffect(() => {
    const row = kind === 'time' ? node.current?.closest('.dodd-row') : null;
    const link = row ? titleOf(row) : null;
    if (!link?.matches('a')) return undefined;
    const others = () => (link.getAttribute('aria-describedby') ?? '').split(' ').filter((other) => other && other !== id);
    link.setAttribute('aria-describedby', [...others(), id].join(' '));
    return () => {
      const left = others().join(' ');
      if (left) link.setAttribute('aria-describedby', left);
      else link.removeAttribute('aria-describedby');
    };
  });
  return { ref, 'data-row-tip': kind, ...(kind === 'time' ? { id } : undefined) };
}

/** The tip of a row's progress bar, to stand right after the bar. */
export function BarTip({ text }: { text: string }): ReactElement {
  return toReact(tipTree(text), { parts: { root: useRowTip('bar') } });
}
