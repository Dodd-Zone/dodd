"use client";

import { useId, useState, type ReactNode } from "react";

/** Desktop controls stay in the toolbar. On phones, Filters opens them below search. */
export function CompactFilters({ children, summary }: { children: ReactNode; summary?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="c-btn c-btn--secondary compact-filters-toggle" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        Filters{summary ? ` · ${summary}` : ""}
      </button>
      <div id={id} className="compact-filters" data-open={open ? "" : undefined}>{children}</div>
    </>
  );
}
