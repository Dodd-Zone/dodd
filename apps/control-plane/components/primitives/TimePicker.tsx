"use client";

// The dashboard's time picker, in place of <input type="time">.
//
// The value is "HH:MM" (24 hours), or "" for none. The popover has an hour
// column, a minute column in 5-minute steps (plus the current minute when it is
// not a multiple of five), Now and Done. Choosing in a column changes a draft;
// Done or Enter sets it, so scrolling through hours does not save each one.
// Keys: Down on the trigger or a click opens it; Up and Down move in a column,
// Left and Right switch column, Enter confirms, Escape closes and returns focus
// to the trigger. Portalled to <body>, fixed, and every key is stopped here so
// the window shortcuts do not fire while it has focus.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/Icon";

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const GAP = 6;

function parse(v: string): [number, number] | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? [Number(m[1]), Number(m[2])] : null;
}

interface Place {
  left: number;
  top?: number;
  bottom?: number;
}

export function TimePicker({
  value,
  onChange,
  id,
  disabled = false,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const popId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const focusCol = useRef<"hour" | "minute" | null>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  const [draft, setDraft] = useState<[number, number]>([9, 0]);

  const [h, mi] = draft;
  const minutes = Array.from({ length: 12 }, (_, i) => i * 5);
  if (!minutes.includes(mi)) minutes.push(mi), minutes.sort((a, b) => a - b);

  const placePop = useCallback(() => {
    const t = triggerRef.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const vh = window.innerHeight;
    const want = 300;
    const up = vh - r.bottom < want + 12 && r.top > want;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 200));
    setPlace(up ? { left, bottom: vh - r.top + GAP } : { left, top: r.bottom + GAP });
  }, []);

  const openPop = useCallback(() => {
    if (disabled) return;
    setDraft(parse(value) ?? [9, 0]);
    focusCol.current = "hour";
    placePop();
    setOpen(true);
  }, [disabled, value, placePop]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const confirm = useCallback(
    (d: [number, number]) => {
      close();
      const v = `${pad(d[0])}:${pad(d[1])}`;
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

  // Focus the chosen option of a column, and keep it in view.
  useLayoutEffect(() => {
    if (!open) return;
    popRef.current?.querySelectorAll<HTMLElement>('[aria-selected="true"]').forEach((el) => el.scrollIntoView({ block: "center" }));
    if (focusCol.current) {
      popRef.current?.querySelector<HTMLElement>(`[data-col="${focusCol.current}"][aria-selected="true"]`)?.focus({ preventScroll: true });
      focusCol.current = null;
    }
  });

  const onPopKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    const opt = (e.target as HTMLElement).closest<HTMLElement>("[data-col]");
    if (!opt) return;
    const col = opt.dataset.col as "hour" | "minute";
    const list = col === "hour" ? HOURS : minutes;
    const cur = col === "hour" ? h : mi;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = list[Math.max(0, Math.min(list.length - 1, list.indexOf(cur) + (e.key === "ArrowDown" ? 1 : -1)))];
      focusCol.current = col;
      setDraft(col === "hour" ? [next, mi] : [h, next]);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      focusCol.current = col === "hour" ? "minute" : "hour";
      setDraft([h, mi]);
    } else if (e.key === "Enter") {
      e.preventDefault();
      confirm(draft);
    }
  };

  const col = (name: "hour" | "minute", values: number[], cur: number) => (
    <div className="tp-col" role="listbox" aria-label={name === "hour" ? "Hour" : "Minute"}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          role="option"
          data-col={name}
          className="tp-opt"
          aria-selected={v === cur}
          tabIndex={v === cur ? 0 : -1}
          onClick={() => {
            focusCol.current = name;
            setDraft(name === "hour" ? [v, mi] : [h, v]);
          }}
        >
          {pad(v)}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="sel tp-trigger"
        data-open={open || undefined}
        data-empty={!value || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={`${ariaLabel ?? "Time"}: ${value || "not set"}`}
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
        <span className="sel-value">{value || "--:--"}</span>
        <Icon name="clock" size={15} />
      </button>
      {open && place
        ? createPortal(
            <div ref={popRef} id={popId} role="dialog" aria-label="Choose a time" tabIndex={-1} className="pop tp-pop" style={{ left: place.left, top: place.top, bottom: place.bottom }} onKeyDown={onPopKey}>
              <div className="tp-cols">
                {col("hour", HOURS, h)}
                <span className="tp-sep" aria-hidden="true">
                  :
                </span>
                {col("minute", minutes, mi)}
              </div>
              <div className="dp-foot">
                <button
                  type="button"
                  className="a-link"
                  onClick={() => {
                    const n = new Date();
                    focusCol.current = "hour";
                    setDraft([n.getHours(), (Math.round(n.getMinutes() / 5) * 5) % 60]);
                  }}
                >
                  Now
                </button>
                <button type="button" className="abtn abtn--primary abtn--small" onClick={() => confirm(draft)}>
                  Done
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
