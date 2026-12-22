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
  const left = align === 'center' ? a.left + (a.width - p.width) / 2 : a.left;
  popup.style.left = `${Math.max(EDGE, Math.min(left, width - EDGE - p.width))}px`;
  popup.style.top = `${Math.max(EDGE, Math.min(top, height - EDGE - p.height))}px`;
}

/** Shows a popup in the top layer, beside its anchor, and keeps it there while the page scrolls or resizes. Returns the way to hide it. */
export function showAt(popup: HTMLElement, anchor: Element, placement?: Placement): () => void {
  popup.showPopover();
  const move = () => place(popup, anchor, placement);
  move();
  window.addEventListener('scroll', move, true);
  window.addEventListener('resize', move);
  return () => {
    window.removeEventListener('scroll', move, true);
    window.removeEventListener('resize', move);
    if (popup.isConnected) popup.hidePopover();
  };
}
