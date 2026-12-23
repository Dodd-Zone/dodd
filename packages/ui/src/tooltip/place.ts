/** Space between a control and its popup, and the least space kept to the window's edge. */
const GAP = 8;
const EDGE = 8;

export interface Placement {
  /** `right` is for a narrow column of controls, where a tip under one would cover the next. */
  side?: 'bottom' | 'top' | 'right';
  align?: 'center' | 'start';
}

/** Puts a fixed popup beside its anchor: on the other side when it does not fit, and always inside the window. */
export function place(popup: HTMLElement, anchor: Element, { side = 'bottom', align = 'center' }: Placement = {}): void {
  const a = anchor.getBoundingClientRect();
  const p = popup.getBoundingClientRect();
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  if (side === 'right') {
    const right = a.right + GAP;
    const left = a.left - GAP - p.width;
    popup.style.left = `${Math.max(EDGE, right + p.width <= width - EDGE ? right : left)}px`;
    popup.style.top = `${Math.max(EDGE, Math.min(a.top + (a.height - p.height) / 2, height - EDGE - p.height))}px`;
    return;
  }
  const below = a.bottom + GAP;
  const above = a.top - GAP - p.height;
  const fits = { bottom: below + p.height <= height - EDGE, top: above >= EDGE };
  const other = side === 'bottom' ? 'top' : 'bottom';
  const top = (fits[side] || !fits[other] ? side : other) === 'bottom' ? below : above;
  // Where it doesn't fit from the anchor's start on, it ends with the anchor, in line with what stands there.
  const start = a.left + p.width <= width - EDGE ? a.left : a.right - p.width;
  const left = align === 'center' ? a.left + (a.width - p.width) / 2 : start;
  popup.style.left = `${Math.max(EDGE, Math.min(left, width - EDGE - p.width))}px`;
  popup.style.top = `${Math.max(EDGE, Math.min(top, height - EDGE - p.height))}px`;
}

/** Shows a popup in the top layer, a `<dialog>` as a modal one, and calls `move` now and whenever the page scrolls or resizes, or a phone's keyboard comes. Returns the way to hide it. */
function show(popup: HTMLElement, move: () => void): () => void {
  const dialog = popup instanceof HTMLDialogElement ? popup : null;
  if (dialog) dialog.showModal();
  else popup.showPopover();
  move();
  const onScroll = (e: Event) => {
    if (!popup.contains(e.target as Node)) move(); // not for a list that scrolls inside it
  };
  const seen = window.visualViewport;
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', move);
  seen?.addEventListener('resize', move);
  seen?.addEventListener('scroll', move);
  return () => {
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', move);
    seen?.removeEventListener('resize', move);
    seen?.removeEventListener('scroll', move);
    if (dialog) dialog.close();
    else if (popup.isConnected) popup.hidePopover();
  };
}

/** Shows a popup in the top layer, beside its anchor, and keeps it there while the page scrolls or resizes. Returns the way to hide it. */
export const showAt = (popup: HTMLElement, anchor: Element, placement?: Placement): (() => void) => show(popup, () => place(popup, anchor, placement));

/** Space between a control and its list: half of that of a menu, because they are as wide as each other. */
const LIST_GAP = 4;
/** A list is never made lower than this: rather a part of it is out of sight. */
const LEAST = 120;

/**
 * Shows a list beside its control: at least as wide, and no higher than the room there (`--_room`). Its side goes by the greatest height it
 * has wanted since it opened: options that come later may move it, but a list that gets shorter as somebody types does not jump.
 */
export function showListAt(popup: HTMLElement, anchor: Element): () => void {
  let full = 0;
  popup.style.cssText = '';
  const move = () => {
    const a = anchor.getBoundingClientRect();
    const { clientWidth: width, clientHeight: height } = document.documentElement;
    const room = { below: height - EDGE - a.bottom - LIST_GAP, above: a.top - LIST_GAP - EDGE };
    popup.style.minWidth = `${a.width}px`;
    full = Math.max(full, popup.offsetHeight);
    const above = room.below < full && room.above > room.below;
    popup.style.setProperty('--_room', `${Math.max(LEAST, above ? room.above : room.below)}px`);
    popup.style.top = above ? 'auto' : `${a.bottom + LIST_GAP}px`;
    popup.style.bottom = above ? `${height - a.top + LIST_GAP}px` : 'auto';
    popup.style.left = `${Math.max(EDGE, Math.min(a.left, width - EDGE - popup.offsetWidth))}px`;
  };
  const hide = show(popup, move);
  // Not a ResizeObserver: a list that is already as high as the room does not get higher, and moving it from there is a loop.
  const grown = new MutationObserver(() => {
    const list = popup.querySelector("[data-part='list']");
    const scrolled = list?.scrollTop ?? 0;
    popup.style.removeProperty('--_room'); // as high as it wants to be, to measure it
    move();
    if (list) list.scrollTop = scrolled;
  });
  grown.observe(popup, { childList: true, characterData: true, subtree: true });
  // Chips that go on a second line make the control higher. Where the list is does not change that, so this is no loop.
  const wrapped = new ResizeObserver(move);
  wrapped.observe(anchor);
  return () => {
    grown.disconnect();
    wrapped.disconnect();
    hide();
  };
}

/** Shows a sheet over all that can be seen of the page, which is less while a phone's keyboard is there. What somebody types in stays in view when it comes. */
export function showSheet(popup: HTMLDialogElement): () => void {
  let before = 0;
  popup.style.cssText = '';
  return show(popup, () => {
    const seen = window.visualViewport;
    // A page that is zoomed in shows less of itself too, and there the sheet stays as it is.
    const covered = seen && Math.abs(seen.scale - 1) < 0.01;
    popup.style.top = `${covered ? seen.offsetTop : 0}px`;
    const height = covered ? seen.height : window.innerHeight;
    popup.style.height = `${height}px`;
    const typedIn = document.activeElement;
    if (height < before && typedIn && popup.contains(typedIn)) typedIn.scrollIntoView({ block: 'nearest' });
    before = height;
  });
}
