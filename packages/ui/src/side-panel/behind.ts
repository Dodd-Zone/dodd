/** What stays within reach beside a sheet: other dialogs, what a control of the record opened at the end of the page, and what announces or shows messages. */
const STAYS = '.dodd-panel-scrim, .dodd-toasts, [aria-live], dialog[open], [aria-modal="true"], body > [popover]:popover-open';

/**
 * Takes everything outside `panel` out of reach, for the pointer, the keyboard and assistive technology, also what comes later. Returns what undoes it.
 * What is added to the end of the page later stays within reach: menus, lists and calendars that a control of the record opens are drawn there.
 */
export function holdBack(panel: Element): () => void {
  const held = new Set<HTMLElement>();
  const before = new Set(Array.from(document.body.children));
  const hold = (el: Element) => {
    if (!(el instanceof HTMLElement) || el.inert || el.matches(STAYS)) return;
    if (el.querySelector(STAYS)) return Array.from(el.children).forEach(hold);
    el.inert = true;
    held.add(el);
  };
  const letGo = (el: HTMLElement) => {
    el.inert = false;
    held.delete(el);
  };
  const holdAll = () => {
    for (const el of held) if (el.querySelector(STAYS)) letGo(el); // a message or a dialog came into it: only what is around that is held
    for (let at = panel; at !== document.body && at.parentElement; at = at.parentElement) {
      for (const other of Array.from(at.parentElement.children)) if (other !== at && (at.parentElement !== document.body || before.has(other))) hold(other);
    }
  };
  holdAll();
  const later = new MutationObserver((changes) => { if (changes.some((c) => c.addedNodes.length && !panel.contains(c.target))) holdAll(); });
  later.observe(document.body, { childList: true, subtree: true });
  return () => {
    later.disconnect();
    held.forEach(letGo);
  };
}

const ROW = '.dodd-row [data-part="title"][href]';
const rowsOf = (list: Element | null | undefined) => Array.from(list?.querySelectorAll<HTMLElement>(ROW) ?? []);
const LAYER = '[role="menu"], [role="listbox"], [popover]';
/** What somebody pressed. An item of a menu or a list goes away with it, so there it is the button that opened the menu; null where nothing says which one that is. */
export function openerOf(el: Element | null): Element | null {
  const layer = el?.closest(LAYER);
  if (!layer) return el;
  const id = CSS.escape(layer.id);
  const button = layer.id ? document.querySelector(`[aria-controls~="${id}"], [popovertarget="${id}"]`) : null;
  return button && !layer.contains(button) ? openerOf(button) : null;
}

export interface Place { row: HTMLElement; index: number }

/** The row whose record is open, and the how manieth it is. Where two rows show it, the one that was pressed. */
export function placeOf(list: Element | null | undefined, opener: Element | null): Place | undefined {
  const rows = rowsOf(list);
  const open = rows.filter((r) => r.closest('.dodd-row[data-selected]'));
  const row = open.find((r) => r === opener) ?? open[0] ?? rows.find((r) => r === opener);
  return row && { row, index: rows.indexOf(row) };
}

/** Gives focus back: to the row, to the one that took its place, to what opened the record, to the list, else to what the page is about: a sheet that a host opens later than the press does not know its opener. */
export function giveBack(list: HTMLElement | null | undefined, place: Place | undefined, opener: Element | null): void {
  const rows = rowsOf(list);
  const next = place && rows[Math.min(place.index, rows.length - 1)];
  for (const el of [place?.row, next, opener]) {
    if (!(el instanceof HTMLElement) || !el.isConnected) continue;
    el.focus();
    if (document.activeElement === el) return;
  }
  const rest = list ?? document.querySelector<HTMLElement>('main, [role="main"]');
  if (!rest) return;
  if (rest.tabIndex < 0 && !rest.hasAttribute('tabindex')) rest.tabIndex = -1;
  rest.focus({ preventScroll: !list });
}
