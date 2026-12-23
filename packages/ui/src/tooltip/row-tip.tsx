'use client';
// A tip for a text in a row. The row's link is stretched over that text, so the row is watched and the text under the pointer is looked
// up. The link stays on top, so every press is still its own. The tip comes right after its text, as `tipTree` asks.
import { useCallback, useEffect, useId, useRef, type ReactElement } from 'react';
import { toReact } from '../react.ts';
import { showAt } from './place.ts';
import { tipTree } from './tip.ts';

/** With the keyboard on a row only one tip can show: the time's, and without a time the first other one. */
type Kind = 'time' | 'text';

const titleOf = (row: Element) => row.querySelector(':scope > [data-part="main"] > [data-part="title"]');

/** One tip on the whole page, so that two never cover each other. */
let shown: { tip: HTMLElement; off: () => void } | null = null;
/** The tip whose text the mouse is on. Nothing is done until that changes, so a tip that Escape or a press hid stays away. */
let over: HTMLElement | null = null;
/** Where the mouse was last seen on a row, or anywhere while a tip shows. */
let at = { x: 0, y: 0 };
/** The link that Tab or an arrow key brought the focus to. Focus that a script or the browser gave has no tip. */
let keyed: Element | null = null;

function hide(): void {
  shown?.off();
  shown = null;
}

function show(tip: HTMLElement): void {
  if (shown?.tip === tip) return;
  hide();
  const unplace = showAt(tip, tip.previousElementSibling!, { align: 'start' });
  const stop = new AbortController();
  const listen = { capture: true, signal: stop.signal };
  // Focus that goes elsewhere, such as into a sheet, takes the tip with it, also from under a resting mouse.
  const row = tip.closest('.dodd-row')!;
  document.addEventListener('focusin', (e) => { if (!row.contains(e.target as Node)) hide(); }, listen);
  // Escape goes on: a panel around the list closes with the same press.
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); }, listen);
  document.addEventListener('pointerdown', hide, listen);
  // The tip takes no pointer, and the mouse may leave its box for a place outside every row, or the window.
  document.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') follow(e.clientX, e.clientY, e.target as Element); }, listen);
  document.addEventListener('pointerout', (e) => { if (e.pointerType === 'mouse' && !e.relatedTarget) point(null); }, listen);
  // A list that scrolls under a resting mouse moves the tip and its text away. This comes after `showAt` has moved the tip.
  window.addEventListener('scroll', () => { if (over === tip) follow(at.x, at.y, document.elementFromPoint(at.x, at.y)); }, listen);
  shown = { tip, off: () => { stop.abort(); unplace(); } };
}

/** Whether a point is in the box of the shown tip, or in the gap between that and its text. */
function holds(x: number, y: number): boolean {
  if (!shown) return false;
  const box = shown.tip.getBoundingClientRect();
  const text = shown.tip.previousElementSibling!.getBoundingClientRect();
  // The tip stands below its text, or above it.
  return x >= box.left && x <= box.right && y >= Math.min(box.top, text.bottom) && y <= Math.max(box.bottom, text.top);
}

/** The tip of the text at a point, where `target` is the element that has the pointer there. */
function under(target: Element | null, x: number, y: number): HTMLElement | null {
  const row = target?.closest('.dodd-row');
  if (!row) return null;
  const title = titleOf(row);
  let hits: Element[] | undefined;
  // On the text itself, or on the link that lies over it. A bar that is a link keeps its pointer to itself.
  const on = (text: Element) => !text.matches('a.dodd-progress') && (text.contains(target) || (target === title && (hits ??= document.elementsFromPoint(x, y)).includes(text)));
  return [...row.querySelectorAll<HTMLElement>('[data-row-tip]')].find((tip) => on(tip.previousElementSibling!)) ?? null;
}

const keyboardTip = (row: Element) =>
  keyed && keyed === titleOf(row) ? (row.querySelector<HTMLElement>('[data-row-tip="time"]') ?? row.querySelector<HTMLElement>('[data-row-tip]')) : null;

/** The mouse is on the text of `tip`, or on none; off a text, a row with the keyboard has its own tip back. */
function point(tip: HTMLElement | null): void {
  if (tip === over) return;
  const left = over?.closest('.dodd-row');
  over = tip;
  const next = tip ?? (left ? keyboardTip(left) : null);
  if (next) show(next);
  else if (shown && left?.contains(shown.tip)) hide();
}

/** The mouse is here. While it is in the box of the shown tip, nothing hides or replaces that. */
function follow(x: number, y: number, target: Element | null): void {
  at = { x, y };
  if (!holds(x, y)) point(under(target, x, y));
}

/** The listeners of one row, for all of its tips. Returns the way to take them off. */
function watch(row: HTMLElement): () => void {
  const stop = new AbortController();
  const listen = { signal: stop.signal };
  // A finger and a pen open the record, which shows the exact time.
  row.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') follow(e.clientX, e.clientY, e.target as Element); }, listen);
  row.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') follow(e.clientX, e.clientY, e.relatedTarget as Element | null); }, listen);
  // A Tab or arrow key that comes up on the link without having gone down there is the one that brought the focus.
  let arrived = false;
  row.addEventListener('focusin', (e) => { if (e.target === titleOf(row)) arrived = true; }, listen);
  row.addEventListener('keydown', (e) => { if (e.target === titleOf(row)) arrived = false; }, listen);
  row.addEventListener('keyup', (e) => {
    if (!arrived || e.target !== titleOf(row) || !/^(Tab$|Arrow)/.test(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    arrived = false;
    keyed = e.target as Element;
    const tip = keyboardTip(row);
    if (tip) show(tip);
  }, listen);
  row.addEventListener('focusout', (e) => {
    if (e.target !== titleOf(row)) return;
    keyed = null;
    if (shown && row.contains(shown.tip)) hide();
  }, listen);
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
    if (over === tip) over = null;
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

/** The tip of a row's progress bar, or of a number that may be too low, to stand right after it. */
export function TextTip({ text }: { text: string }): ReactElement {
  return toReact(tipTree(text), { parts: { root: useRowTip('text') } });
}
