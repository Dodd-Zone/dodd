"use client";

// Rows with a "show N more" toggle. Overview used to cut every section at a
// hard .slice(0, 6), so a seventh active mission or ticket simply vanished
// with nothing saying it existed. The rows stay server-rendered (passed in
// as children); only the toggle needs the client.

import { Children, useState, type ReactNode } from "react";

export function MoreRows({ limit = 6, children }: { limit?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const all = Children.toArray(children);
  const hidden = all.length - limit;
  if (hidden <= 0) return <div className="s-rows">{all}</div>;
  return (
    <div className="s-rows">
      {open ? all : all.slice(0, limit)}
      <button type="button" className="s-more" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? "show fewer" : `show ${hidden} more`}
      </button>
    </div>
  );
}
