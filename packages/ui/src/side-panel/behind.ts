/** What stays within reach beside a sheet: other dialogs, and what announces or shows messages. */
const STAYS = '.dodd-panel-scrim, .dodd-toasts, [aria-live], dialog[open], [aria-modal="true"]';

/** Takes everything outside `panel` out of reach, for the pointer, the keyboard and assistive technology. Returns what undoes it. */
export function holdBack(panel: Element): () => void {
  const held: HTMLElement[] = [];
  const hold = (el: Element) => {
    if (!(el instanceof HTMLElement) || el.inert || el.matches(STAYS)) return;
    if (el.querySelector(STAYS)) return Array.from(el.children).forEach(hold);
    el.inert = true;
    held.push(el);
  };
  for (let at = panel; at !== document.body && at.parentElement; at = at.parentElement) {
    for (const other of Array.from(at.parentElement.children)) if (other !== at) hold(other);
  }
  return () => { for (const el of held) el.inert = false; };
}

const ROW = '.dodd-row [data-part="title"][href]';
const rowsOf = (list: Element | null | undefined) => Array.from(list?.querySelectorAll<HTMLElement>(ROW) ?? []);
export interface Place { row: HTMLElement; index: number }

/** The row whose record is open, and the how manieth it is. */
export function placeOf(list: Element | null | undefined, opener: Element | null): Place | undefined {
  const rows = rowsOf(list);
  const row = rows.find((r) => r.closest('.dodd-row[data-selected]')) ?? rows.find((r) => r === opener);
  return row && { row, index: rows.indexOf(row) };
}

/** Gives focus back: to the row, to the one that took its place, to what opened the record, else to the list. */
export function giveBack(list: HTMLElement | null | undefined, place: Place | undefined, opener: Element | null): void {
  const rows = rowsOf(list);
  const next = place && rows[Math.min(place.index, rows.length - 1)];
  for (const el of [place?.row, next, opener]) {
    if (!(el instanceof HTMLElement) || !el.isConnected) continue;
    el.focus();
    if (document.activeElement === el) return;
  }
  if (!list) return;
  if (list.tabIndex < 0 && !list.hasAttribute('tabindex')) list.tabIndex = -1;
  list.focus();
}
