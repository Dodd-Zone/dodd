"use client";

// Tabs (Carbon base component): the WAI-ARIA tabs pattern. A tablist of
// buttons, each controlling one tabpanel; only the selected tab is in the Tab
// order, and the arrow keys, Home and End move between tabs and select them
// (automatic activation). Only the selected panel renders.
//
// Use it for sections that swap content in place. Sections that are separate
// addresses (System's ?tab=jobs) stay links in a <nav>, not tabs.
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabDef {
  id: string;
  label: ReactNode;
  /** A count or state after the label. */
  badge?: ReactNode;
  panel: ReactNode;
}

/** The index the key moves to, or null for a key the tablist ignores. */
export function nextTabIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export function Tabs({
  label,
  tabs,
  selected,
  onSelect,
  className,
}: {
  /** Names the tablist for assistive technology. */
  label: string;
  tabs: TabDef[];
  selected: string;
  onSelect: (id: string) => void;
  className?: string;
}) {
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, tabs.findIndex((t) => t.id === selected));

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const next = nextTabIndex(e.key, current, tabs.length);
    if (next == null) return;
    e.preventDefault();
    onSelect(tabs[next].id);
    refs.current[next]?.focus();
  }

  const active = tabs[current];
  return (
    <div className={["c-tabs", className ?? ""].filter(Boolean).join(" ")}>
      <div role="tablist" aria-label={label} className="c-tablist" onKeyDown={onKeyDown}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${t.id}`}
            aria-selected={i === current}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={i === current ? 0 : -1}
            className="c-tab"
            onClick={() => onSelect(t.id)}
          >
            <span>{t.label}</span>
            {t.badge != null ? <span className="c-tab-badge">{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {active ? (
        <div role="tabpanel" id={`${base}-panel-${active.id}`} aria-labelledby={`${base}-tab-${active.id}`} tabIndex={0} className="c-tabpanel">
          {active.panel}
        </div>
      ) : null}
    </div>
  );
}
