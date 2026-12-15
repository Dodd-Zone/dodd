"use client";

// The dashboard's date picker, in place of <input type="date">, whose calendar
// the browser draws in its own light style with black icons.
//
// The value is a YYYY-MM-DD string, or "" for no date (what the task API uses).
// The trigger shows "26 Oct 2026" or the placeholder; the popover is a
// Monday-first month grid with Clear and Today. Keys: Down on the trigger or a
// click opens it; in the grid the arrows move by day and week, Page Up and Page
// Down by month, Enter or Space picks, Escape closes and returns focus to the
// trigger. The popover is portalled to <body> with fixed positioning, so no
// scrolling container clips it, and every key is stopped here so the window
// shortcuts (n, digits, j and k) do not fire while it has focus.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/Icon";
import { isCalendarDate } from "@dodd/tasks/derive";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import { dateInZone } from "@/lib/zone-time";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const WIDTH = 292;
const GAP = 6;

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
/** A day on the calendar, or null: a hand-edited "2027-13-01" or "2027-02-30" is not one. */
const parse = (iso: string): [number, number, number] | null => {
  const m = isCalendarDate(iso) ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])] : null;
};
/** "26 Oct 2026"; a value that is not a calendar day is shown as written. */
export function formatDate(iso: string): string {
  const p = parse(iso);
  return p ? `${p[2]} ${MONTHS[p[1]].slice(0, 3)} ${p[0]}` : iso ? `${iso} (not a real date)` : "";
}
const addDays = (iso: string, n: number) => {
  const p = parse(iso)!;
  const d = new Date(p[0], p[1], p[2] + n);
  return toIso(d.getFullYear(), d.getMonth(), d.getDate());
};
const addMonths = (iso: string, n: number) => {
  const p = parse(iso)!;
  const last = new Date(p[0], p[1] + n + 1, 0).getDate();
  const d = new Date(p[0], p[1] + n, Math.min(p[2], last));
  return toIso(d.getFullYear(), d.getMonth(), d.getDate());
};

interface Place {
  left: number;
  top?: number;
  bottom?: number;
}

export function DatePicker({
  value,
  onChange,
  id,
  disabled = false,
  placeholder = "Pick a date",
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  "aria-label"?: string;
}) {
  const popId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const focusAfter = useRef(false);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [focus, setFocus] = useState("");
  const [today, setToday] = useState("");
  // Today is the workspace's date (V60-47): a browser a day ahead must not pick tomorrow.
  const zone = useWorkspaceZone();

  const view = parse(focus) ?? [new Date().getFullYear(), new Date().getMonth(), 1];

  const placePop = useCallback(() => {
    const t = triggerRef.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const vh = window.innerHeight;
    const want = 330;
    const up = vh - r.bottom < want + 12 && r.top > want;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - Math.min(WIDTH, window.innerWidth - 16) - 8));
    setPlace(up ? { left, bottom: vh - r.top + GAP } : { left, top: r.bottom + GAP });
  }, []);

  const openPop = useCallback(() => {
    if (disabled) return;
    const t = dateInZone(new Date(), zone);
    setToday(t);
    setFocus(parse(value) ? value : t);
    focusAfter.current = true;
    placePop();
    setOpen(true);
  }, [disabled, value, placePop, zone]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const pick = useCallback(
    (v: string) => {
      close();
      if (v !== value) onChange(v);
    },
    [close, value, onChange],
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (triggerRef.current?.contains(n) || popRef.current?.contains(n)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return;
      placePop();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", placePop);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", placePop);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close, placePop]);

  // Move focus to the focused day after the grid renders (open, key moves, month change).
  useLayoutEffect(() => {
    if (!open || !focusAfter.current) return;
    focusAfter.current = false;
    popRef.current?.querySelector<HTMLButtonElement>(`[data-iso="${focus}"]`)?.focus({ preventScroll: true });
  });

  const move = (iso: string) => {
    focusAfter.current = true;
    setFocus(iso);
  };

  const onPopKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Tab" && e.target === popRef.current) return;
    const onDay = (e.target as HTMLElement).closest("[data-iso]");
    if (!onDay || !parse(focus)) return;
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
    };
    if (step[e.key]) {
      e.preventDefault();
      move(step[e.key]());
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick((onDay as HTMLElement).dataset.iso!);
    }
  };

  const [vy, vm] = view;
  const first = (new Date(vy, vm, 1).getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(vy, vm, i - first + 1);
    return { iso: toIso(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), out: d.getMonth() !== vm, month: d.getMonth(), year: d.getFullYear() };
  });
  const text = value ? formatDate(value) : "";

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="sel dp-trigger"
        data-open={open || undefined}
        data-empty={!value || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${ariaLabel ?? "Date"}: ${text || "no date"}`}
        disabled={disabled}
        onClick={() => (open ? close() : openPop())}
        onKeyDown={(e) => {
          if (e.ctrlKey || e.metaKey) return;
          e.stopPropagation();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            openPop();
          }
        }}
      >
        <span className="sel-value">{text || placeholder}</span>
        <Icon name="today" size={15} />
      </button>
      {open && place
        ? createPortal(
            <div
              ref={popRef}
              id={popId}
              role="dialog"
              aria-label="Choose a date"
              tabIndex={-1}
              className="pop dp-pop"
              style={{ left: place.left, top: place.top, bottom: place.bottom, width: Math.min(WIDTH, window.innerWidth - 16) }}
              onKeyDown={onPopKey}
            >
              <div className="dp-head">
                <b>
                  {MONTHS[vm]} {vy}
                </b>
                <span>
                  <button type="button" className="dp-nav" aria-label="Previous month" onClick={() => move(addMonths(focus, -1))}>
                    <Icon name="chevron" className="flip" />
                  </button>
                  <button type="button" className="dp-nav" aria-label="Next month" onClick={() => move(addMonths(focus, 1))}>
                    <Icon name="chevron" />
                  </button>
                </span>
              </div>
              <div className="dp-grid" role="grid" aria-label={`${MONTHS[vm]} ${vy}`}>
                {DOW.map((d) => (
                  <span key={d} className="dp-dow" role="columnheader">
                    {d}
                  </span>
                ))}
                {cells.map((c) => (
                  <button
                    key={c.iso}
                    type="button"
                    role="gridcell"
                    data-iso={c.iso}
                    className="dp-day"
                    data-out={c.out || undefined}
                    data-today={c.iso === today || undefined}
                    data-selected={c.iso === value || undefined}
                    aria-selected={c.iso === value}
                    aria-label={`${c.day} ${MONTHS[c.month]} ${c.year}`}
                    tabIndex={c.iso === focus ? 0 : -1}
                    onClick={() => pick(c.iso)}
                  >
                    {c.day}
                  </button>
                ))}
              </div>
              <div className="dp-foot">
                <button type="button" className="a-link" onClick={() => pick("")}>
                  Clear
                </button>
                <button type="button" className="a-link" onClick={() => pick(today)}>
                  Today
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
