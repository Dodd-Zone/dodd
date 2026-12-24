import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from 'react';
import { TYPING } from '../typing.ts';
import { useLostFocus } from '../use-lost-focus.ts';
import { giveBack, holdBack, openerOf, placeOf, type Place } from './behind.ts';
import type { PanelForm } from './use-panel-form.ts';

const nowhere = () => !document.activeElement || document.activeElement === document.body;
const SHEET = '.dodd-panel[aria-modal="true"]';
const OTHER_DIALOG = 'dialog[open], [aria-modal="true"], [popover="auto"]:popover-open, [popover=""]:popover-open';

/** Whether another dialog lies over `panel`. Of two sheets it is the one that stands later in the page; a sheet always lies over a column. */
const liesOver = (other: Element, panel: Element, form: PanelForm) =>
  other !== panel && !other.contains(panel) && !(form === 'sheet' && other.matches(SHEET) && other.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING);

interface PanelFocus {
  root: RefObject<HTMLElement | null>;
  /** What names the record: its heading, or the panel itself. */
  target: RefObject<HTMLElement | null>;
  list: RefObject<HTMLElement | null> | undefined;
  record: string;
  form: Exclude<PanelForm, 'auto'>;
  /** The record has an address of its own: there is no list to go back to. */
  alone: boolean;
  takeFocus: boolean;
  onClose: (() => void) | undefined;
}

/** Where focus is while a panel opens, changes its record, loses a control and closes; and what Escape does. Spread the result on the panel. */
export function usePanelFocus({ root, target, list, record, form, alone, takeFocus, onClose }: PanelFocus) {
  const opener = useRef<Element | null>(null);
  const place = useRef<Place | undefined>(undefined);
  const pressed = useRef<Element | null>(null);
  const shown = useRef<string | null>(null);
  const stood = useRef(form);
  const lost = useRef(false);
  /** Somebody closed it with Escape, from wherever that was. */
  const sentAway = useRef(false);
  const now = useRef({ list, alone, onClose, form });
  now.current = { list, alone, onClose, form };
  // While drawing: once the page has changed, the item of the menu that opened this record is gone, and nothing says whose it was.
  if (shown.current !== record && typeof document !== 'undefined') pressed.current = nowhere() ? null : openerOf(document.activeElement);

  useLayoutEffect(() => {
    const panel = root.current!;
    const active = document.activeElement;
    const from = nowhere() ? pressed.current : openerOf(active);
    pressed.current = null;
    if (from?.isConnected && !panel.contains(from)) opener.current = from;
    if (shown.current !== record) place.current = undefined;
    // On every change, because the row is no longer marked, or gone, by the time the panel closes.
    place.current = placeOf(list?.current, opener.current) ?? place.current;
    const moved = shown.current !== record;
    // Behind a sheet nothing can keep focus.
    const covers = form === 'sheet' && (moved || stood.current !== form) && !panel.contains(active);
    shown.current = record;
    stood.current = form;
    if ((moved && takeFocus) || covers) target.current?.focus({ preventScroll: form !== 'page' || target.current === panel });
  });

  useLayoutEffect(() => (form === 'sheet' ? holdBack(root.current!) : undefined), [form, root]);

  useLayoutEffect(() => {
    const panel = root.current!;
    let entered = panel.contains(document.activeElement);
    const enter = () => { entered = true; };
    panel.addEventListener('focusin', enter);
    return () => {
      panel.removeEventListener('focusin', enter);
      const had = nowhere() ? null : document.activeElement;
      // Once the page has changed: the list may only be there then.
      queueMicrotask(() => {
        // Also what went away together with the panel, such as the item of a menu that is drawn at the end of the page.
        const ours = !had || panel.contains(had) || !had.isConnected;
        // A panel that nobody pressed for, went into or closed, and that no row shows, has nothing to give back: a page that draws it while it loads,
        // and then itself in its place, must not send the focus to the whole page.
        const owes = entered || sentAway.current || opener.current !== null || place.current !== undefined;
        if (ours && owes && !panel.isConnected && !now.current.alone && (nowhere() || !document.activeElement!.isConnected)) giveBack(now.current.list?.current, place.current, opener.current);
      });
    };
  }, [root]);

  useEffect(() => {
    // On the window, after everything in the page had its chance to use the key.
    const onKey = (e: KeyboardEvent) => {
      const { list, form, onClose } = now.current;
      const active = document.activeElement;
      const panel = root.current!;
      // A key that is held down says it again and again: it left a field, and must not go on to close the panel.
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || e.isComposing || !onClose) return;
      // From the list too, and for a sheet from another sheet under it. The page around the panel, which has focus after a link led here, is nowhere.
      if (!nowhere() && !active!.contains(panel) && !panel.contains(active) && !(form === 'panel' ? list?.current?.contains(active) : form === 'sheet' && active!.closest(SHEET))) return;
      if (Array.from(document.querySelectorAll(OTHER_DIALOG)).some((other) => liesOver(other, panel, form))) return;
      e.preventDefault();
      // What was typed must not go with one press: the first one only leaves the field.
      if (panel.contains(active) && active!.matches(TYPING)) target.current?.focus({ preventScroll: true });
      else {
        sentAway.current = true;
        onClose();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [root, target]);

  // A part of the record may take its own control away without a word to the panel: then the panel looks after the focus too.
  const [, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const parts = new MutationObserver(() => { if (nowhere()) look(); });
    parts.observe(root.current!, { childList: true, subtree: true });
    return () => parts.disconnect();
  }, [root]);

  // A control that goes away with focus in it. A component in the panel that gives focus on by itself, such as a question, does that first.
  const keepFocus = useLostFocus(() => {
    lost.current = true;
    return null;
  });
  useEffect(() => {
    if (lost.current && nowhere()) target.current?.focus({ preventScroll: true });
    lost.current = false;
  });
  return keepFocus;
}
