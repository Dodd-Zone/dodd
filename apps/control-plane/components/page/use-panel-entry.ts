"use client";

import { useEffect, useRef, type MouseEvent, type RefObject } from "react";
import { isKeyPress } from "@dodd/ui";
import { BESIDE, RECORD } from "./use-list-steps";

/**
 * The keyboard's way from a row into its record beside the list: Enter on the row opens it and goes to its title, and does so too when it is
 * open already, after the arrow keys. A mouse leaves the focus where it was. Escape closes the record and leads back to the row. Returns what
 * the list does on a click.
 */
export function usePanelEntry(list: RefObject<HTMLElement | null>, id: string | null | undefined) {
  /** The row whose record was asked for with Enter, until that is open. */
  const asked = useRef<Element>(null);
  const enter = () => {
    // Over the list, on a narrower screen, the panel takes the focus itself.
    if (!window.matchMedia(BESIDE).matches) return;
    const panel = list.current?.closest(".dodd-page")?.querySelector(":scope > [data-part='panel']");
    if (!panel || panel.contains(document.activeElement)) return;
    (panel.querySelector<HTMLElement>("h2[tabindex='-1']") ?? panel.querySelector<HTMLElement>("[tabindex='-1']"))?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const row = asked.current;
    asked.current = null;
    // Not when the focus has gone on meanwhile, such as into the search.
    if (row && id && (row === document.activeElement || document.activeElement === document.body)) enter();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps -- when another one opens
  return (e: MouseEvent) => {
    const link = (e.target as Element).closest("a[data-part='title']");
    const byKey = link && isKeyPress(e.nativeEvent) && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
    const open = Boolean(link?.closest(`${RECORD}[data-selected]`));
    asked.current = byKey && !open ? link : null;
    if (byKey && open) enter();
  };
}
