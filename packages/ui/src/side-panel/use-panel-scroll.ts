import { useLayoutEffect, useRef, type RefObject } from 'react';
import { formNow, type PanelForm } from './use-panel-form.ts';

type Form = Exclude<PanelForm, 'auto'>;
/** What stands at the upper edge: the elements around it, the innermost last, and how far into that one the edge is. */
interface Spot { path: Element[]; part: number }

function scrollerOf(panel: Element): Element {
  for (let at = panel.parentElement; at && at !== document.body; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** What scrolls the record, and the upper edge of what is seen of it: under the panel's header, or under the bar of the page. */
function view(panel: HTMLElement, form: Form): { scroller: Element; edge: number } {
  if (form !== 'page') {
    const header = panel.querySelector(':scope > [data-part="header"]')!;
    const stays = getComputedStyle(header).position === 'sticky';
    return { scroller: panel, edge: panel.getBoundingClientRect().top + (stays ? header.getBoundingClientRect().height : 0) };
  }
  const scroller = scrollerOf(panel);
  const above = scroller === document.scrollingElement ? 0 : Math.max(0, scroller.getBoundingClientRect().top);
  return { scroller, edge: above + (parseFloat(getComputedStyle(panel).scrollMarginTop) || 0) };
}

const by = (scroller: Element, top: number) => scroller.scrollBy({ top, behavior: 'instant' });

/** Null at the top of the record. */
function spotOf(panel: HTMLElement, form: Form): Spot | null {
  const { edge } = view(panel, form);
  if (form === 'page' ? panel.getBoundingClientRect().top >= edge : panel.scrollTop <= 0) return null;
  const path: Element[] = [];
  for (let at: Element | undefined = panel; at;) {
    path.push(at);
    at = Array.from(at.children).find((child) => {
      const { top, bottom } = child.getBoundingClientRect();
      return top <= edge && bottom > edge + 1 && getComputedStyle(child).position !== 'sticky'; // a notice that stays in view is no place in the record
    });
  }
  const { top, height } = path.at(-1)!.getBoundingClientRect();
  return { path, part: height ? (edge - top) / height : 0 };
}

function goTo(panel: HTMLElement, form: Form, spot: Spot | null): void {
  const { scroller, edge } = view(panel, form);
  if (spot) {
    const { top, height } = [...spot.path].reverse().find((el) => el.isConnected)!.getBoundingClientRect();
    by(scroller, top + spot.part * height - edge);
  } else if (form !== 'page') panel.scrollTop = 0;
  else {
    // What the page has above the record, such as its title, is left in view where the record is too.
    const { top } = panel.getBoundingClientRect();
    if (top < edge || top > innerHeight / 2) by(scroller, top - edge);
  }
}

/** Another record starts at its top, and a window that turns or changes its size keeps the place in the record, whatever scrolls it. */
export function usePanelScroll(root: RefObject<HTMLElement | null>, record: string, wanted: PanelForm, form: Form, takeFocus: boolean): void {
  const spot = useRef<Spot | null>(null);
  const shown = useRef<string | null>(null);
  const stood = useRef(form);

  useLayoutEffect(() => {
    const panel = root.current!;
    const [first, moved, turned] = [shown.current === null, shown.current !== record, stood.current !== form];
    shown.current = record;
    stood.current = form;
    if (moved) {
      spot.current = null;
      if (!first || takeFocus) goTo(panel, form, null); // not on a page load, where nobody asked for it
    } else if (turned) {
      const at = spot.current;
      goTo(panel, form, at);
      // Once more before it is painted: the host may hide or show its list after this.
      requestAnimationFrame(() => { if (panel.isConnected && shown.current === record && stood.current === form) goTo(panel, form, at); });
    }
  });

  useLayoutEffect(() => {
    const onScroll = (e: Event) => {
      const panel = root.current;
      // A window that has turned scrolls before the panel hears of it: that is not a place somebody chose.
      if (panel && (e.target as Node).contains(panel) && formNow(wanted) === stood.current) spot.current = spotOf(panel, stood.current);
    };
    addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => removeEventListener('scroll', onScroll, true);
  }, [root, wanted]);
}
