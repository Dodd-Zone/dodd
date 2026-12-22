import { useLayoutEffect, type RefObject } from 'react';

const TOASTS = '--toast-bottom';

/** How much of the window's lower edge the keyboard of a phone covers. */
function keyboard(): number {
  const seen = window.visualViewport;
  if (!seen || Math.abs(seen.scale - 1) > 0.01) return 0;
  const covered = innerHeight - seen.height - seen.offsetTop;
  return covered > 100 ? Math.round(covered) : 0; // less than that is the browser's own bar
}

/**
 * Measures the header, a notice over the record and the footer, which stay in view: the focused control must not end up under them, the footer stands above the
 * keyboard, and toasts stand above the footer.
 */
export function useRoom(root: RefObject<HTMLElement | null>, header: RefObject<HTMLElement | null>, notice: RefObject<HTMLElement | null>, footer: RefObject<HTMLElement | null>, hasNotice: boolean, hasFooter: boolean): void {
  useLayoutEffect(() => {
    const panel = root.current;
    if (!panel || !header.current) return;
    const page = document.documentElement;
    const before = page.style.getPropertyValue(TOASTS);
    let ours: string | null = null;
    const measure = () => {
      const [top, bottom] = [header.current?.offsetHeight ?? 0, footer.current?.offsetHeight ?? 0];
      panel.style.setProperty('--_keyboard', `${keyboard()}px`);
      const room = Math.min(panel.clientHeight, innerHeight) - keyboard();
      // Too little is left between them: then they scroll with the rest.
      const [tallTop, tallBottom] = [top + bottom > room * 0.6, bottom > room * 0.5];
      panel.toggleAttribute('data-tall-header', tallTop);
      panel.toggleAttribute('data-tall-footer', tallBottom);
      panel.style.setProperty('--_header', `${tallTop ? 0 : top}px`);
      panel.style.setProperty('--_footer', `${tallBottom ? 0 : bottom}px`);

      panel.style.setProperty('--_notice', `${hasNotice ? notice.current?.offsetHeight ?? 0 : 0}px`);

      const box = footer.current?.getBoundingClientRect();
      const lift = footer.current ? parseFloat(getComputedStyle(footer.current).bottom) || 0 : 0;
      const atEdge = box && box.height > 0 && Math.abs(innerHeight - lift - box.bottom) <= 1 && box.right > innerWidth / 2;
      const next = atEdge ? `calc(${Math.round(innerHeight - box.top)}px + var(--dodd-space-lg))` : null;
      if (next === ours) return;
      if (next) page.style.setProperty(TOASTS, next);
      else if (page.style.getPropertyValue(TOASTS) === ours) page.style.setProperty(TOASTS, before);
      ours = next;
    };
    const sizes = new ResizeObserver(measure);
    for (const el of [panel, header.current, notice.current, footer.current]) if (el) sizes.observe(el);
    addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('scroll', measure);
    measure();
    return () => {
      sizes.disconnect();
      removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('scroll', measure);
      if (ours && page.style.getPropertyValue(TOASTS) === ours) page.style.setProperty(TOASTS, before);
    };
  }, [root, header, notice, footer, hasNotice, hasFooter]);

  // For a text field the browser brings only the caret into view, and knows nothing of the field's `scroll-margin`.
  useLayoutEffect(() => {
    const panel = root.current!;
    let pressed = false;
    const onPress = (e: PointerEvent) => { pressed = e.type === 'pointerdown'; };
    const onFocus = (e: FocusEvent) => {
      const field = e.target as Element;
      // Under a mouse button that is held down, text that moves would be selected.
      if (!pressed && field.matches('input, textarea') && field.closest('[data-part="body"]')?.parentElement === panel) field.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    };
    const presses = ['pointerdown', 'pointerup', 'pointercancel'] as const;
    for (const name of presses) addEventListener(name, onPress, true);
    panel.addEventListener('focusin', onFocus);
    return () => {
      for (const name of presses) removeEventListener(name, onPress, true);
      panel.removeEventListener('focusin', onFocus);
    };
  }, [root]);
}
