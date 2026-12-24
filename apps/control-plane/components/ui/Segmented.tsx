// Segmented control and filter chips (Carbon kit v0.53, frames 0002, 0019,
// 0113; DESIGN.md "Components"). Server-safe (no hooks): pass `onSelect` from a
// client component, or give each option an `href` for a page's own addresses
// (?view=, ?tab=), which then render as links with aria-current.
// Styles: app/styles/components.css (.c-seg, .c-chips). 44px targets on a phone.
//
//   Segmented    joined, on the canvas: a page's views or queues (List / Board). As links, one takes the place
//                of the other in the history, so Back leaves the page
//   FilterChips  separate square chips with counts: filters of a register

import Link from "next/link";
import type { ReactNode } from "react";

export interface SegOption {
  id: string;
  label: ReactNode;
  /** A mono count after the label ("Open 6"). */
  count?: number | string;
  /** Render as a link to this address instead of a button. */
  href?: string;
  /** Accessible name when the label is not text. */
  title?: string;
}

function Items({
  options,
  isOn,
  onSelect,
  cls,
}: {
  options: SegOption[];
  isOn: (id: string) => boolean;
  onSelect?: (id: string) => void;
  cls: "c-seg" | "c-chip";
}) {
  return (
    <>
      {options.map((o) => {
        const on = isOn(o.id);
        const body = (
          <>
            <span>{o.label}</span>
            {o.count != null && o.count !== "" ? <span className={`${cls}-count`}>{o.count}</span> : null}
          </>
        );
        const className = cls === "c-seg" ? "c-seg-item" : "c-chip";
        return o.href ? (
          <Link key={o.id} href={o.href} className={className} aria-current={on ? "page" : undefined} title={o.title} replace={cls === "c-seg"}>
            {body}
          </Link>
        ) : (
          <button key={o.id} type="button" className={className} aria-pressed={on} title={o.title} onClick={onSelect ? () => onSelect(o.id) : undefined}>
            {body}
          </button>
        );
      })}
    </>
  );
}

/** One choice out of a few: a page's views or queues. */
export function Segmented({
  label,
  options,
  value,
  onSelect,
  className,
}: {
  /** Names the group for assistive technology ("View"). */
  label: string;
  options: SegOption[];
  value: string;
  onSelect?: (id: string) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={["c-seg", className ?? ""].filter(Boolean).join(" ")}>
      <Items options={options} isOn={(id) => id === value} onSelect={onSelect} cls="c-seg" />
    </div>
  );
}

/** Filters of a register: one or several on at once, each with its count. */
export function FilterChips({
  label,
  options,
  selected,
  onSelect,
  className,
  children,
}: {
  label: string;
  options: SegOption[];
  /** The chip or chips that are on. */
  selected: string | readonly string[];
  onSelect?: (id: string) => void;
  className?: string;
  /** Extra controls at the end of the row (a "Filters" button). */
  children?: ReactNode;
}) {
  const on = typeof selected === "string" ? (id: string) => id === selected : (id: string) => selected.includes(id);
  return (
    <div role="group" aria-label={label} className={["c-chips", className ?? ""].filter(Boolean).join(" ")}>
      <Items options={options} isOn={on} onSelect={onSelect} cls="c-chip" />
      {children}
    </div>
  );
}
