"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, type MouseEvent } from "react";
import { useDetailParam } from "@/lib/use-detail-param";

/**
 * The record that a row opens beside its list, kept in the address under `param`. `link` is what the row needs: an address of its own, for a new
 * tab, and a press that stays on the page. `parts`: see useDetailParam. After closing, focus is back on the row; where that is gone, on the list.
 */
export function useOpenRecord(param: string, parts?: readonly string[]) {
  const { value: id, open, close } = useDetailParam(param, { shallow: true, parts });
  const path = usePathname();
  const query = useSearchParams();
  const was = useRef(id);
  useEffect(() => {
    // After the panel has given the focus back itself (lib/use-modal-focus.ts).
    if (was.current && !id) setTimeout(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(".dodd-page [data-part='rows']")?.focus({ preventScroll: true }); }, 0);
    was.current = id;
  }, [id]);
  const link = (to: string) => {
    const q = new URLSearchParams(query);
    q.set(param, to);
    for (const part of parts ?? []) q.delete(part);
    return {
      href: `${path}?${q}`,
      selected: to === id,
      linkProps: {
        onClick: (e: MouseEvent) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab or window
          e.preventDefault();
          open(to);
        },
      },
    };
  };
  return { id, open, close, link };
}
