"use client";

// The dashboard's dropdown (Mission Board kit), in place of the native
// <select>, whose open list the browser draws in its own grey style.
//
// ARIA listbox pattern: the trigger is a button (aria-haspopup="listbox");
// the open list takes focus and tracks the active option with
// aria-activedescendant. Keys: Up / Down / Home / End move, Enter or Space
// picks, Escape or Tab closes, typing jumps to the first option that starts
// with what was typed.
//
// The list is portalled to <body> with fixed positioning: the sessions list,
// the Pulse table tile, the task panel and the dialogs all clip overflow. It
// opens upward when there is more room above.
//
// Every keydown is stopped here (except Ctrl / Cmd chords), so the window
// shortcuts (n = capture, digits = pages, Escape = close the reader) do not
// fire while a dropdown has focus, as they did not on a native select.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useCloseRequest } from "@dodd/ui";

export interface SelectOption<V extends string = string> {
  value: V;
  label: ReactNode;
  /** Plain text for typeahead and the trigger's title when label is not a string. */
  text?: string;
  /** Right-aligned context: a count, a short note. */
  hint?: ReactNode;
  disabled?: boolean;
}

/** The trigger's accessible name: the field's name, then the visible value and
 *  hint, so the name contains the text on the button. */
export function triggerName(name: string, value: string, hint?: ReactNode): string {
  const h = typeof hint === "string" || typeof hint === "number" ? String(hint) : "";
  return [value ? `${name}: ${value}` : name, h].filter(Boolean).join(" ");
}

const LIST_MAX = 320;
const GAP = 4;
const TYPEAHEAD_MS = 600;

interface Placement {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function Select<V extends string = string>({
  value,
  options,
  onChange,
  id,
  className,
  placeholder = "Choose",
  disabled = false,
  autoFocus = false,
  size = "md",
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
}: {
  value: V;
  options: SelectOption<V>[];
  onChange: (value: V) => void;
  id?: string;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  size?: "sm" | "md";
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<Placement | null>(null);
  const typed = useRef({ text: "", at: 0 });

  const selectedIndex = useMemo(() => options.findIndex((o) => o.value === value), [options, value]);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;
  const textOf = (o: SelectOption<V>) => o.text ?? (typeof o.label === "string" ? o.label : String(o.value));

  const firstEnabled = useCallback(
    (from: number, step: 1 | -1) => {
      for (let i = from; i >= 0 && i < options.length; i += step) if (!options[i].disabled) return i;
      return -1;
    },
    [options],
  );

  const place_ = useCallback(() => {
    const t = triggerRef.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const vh = window.innerHeight;
    const below = vh - r.bottom - GAP - 8;
    const above = r.top - GAP - 8;
    const want = Math.min(LIST_MAX, options.length * 34 + 12);
    const up = below < want && above > below;
    const width = Math.max(r.width, 180);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    setPlace(
      up
        ? { left, width, bottom: vh - r.top + GAP, maxHeight: Math.min(LIST_MAX, above) }
        : { left, width, top: r.bottom + GAP, maxHeight: Math.min(LIST_MAX, below) },
    );
  }, [options.length]);

  const openList = useCallback(() => {
    if (disabled) return;
    place_();
    setActive(selectedIndex >= 0 ? selectedIndex : firstEnabled(0, 1));
    setOpen(true);
  }, [disabled, place_, selectedIndex, firstEnabled]);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);
  useCloseRequest(open, close);

  const pick = useCallback(
    (i: number) => {
      const o = options[i];
      if (!o || o.disabled) return;
      close();
      if (o.value !== value) onChange(o.value);
    },
    [options, value, onChange, close],
  );

  // Focus the list when it opens; keep it placed on scroll and resize; close
  // on a press anywhere else.
  useLayoutEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (triggerRef.current?.contains(n) || listRef.current?.contains(n)) return;
      close(false);
    };
    const onMove = () => place_();
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, close, place_]);

  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId]);

  useEffect(() => {
    if (autoFocus) triggerRef.current?.focus();
  }, [autoFocus]);

  const typeahead = (key: string) => {
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < TYPEAHEAD_MS ? typed.current.text : "") + key.toLowerCase(), at: now };
    const q = typed.current.text;
    // One key cycles through the options that start with it; more keys refine
    // the match from the current option on.
    const start = open ? active : selectedIndex;
    const base = start < 0 ? 0 : start + (q.length === 1 ? 1 : 0);
    const order = [...options.keys()].map((k) => (k + base) % options.length);
    return order.find((i) => !options[i].disabled && textOf(options[i]).toLowerCase().startsWith(q)) ?? -1;
  };

  const onTriggerKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    // A closed select has nothing to close: Escape goes on to the dialog around it.
    if (e.key === "Escape") return;
    e.stopPropagation();
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
      e.preventDefault();
      openList();
    } else if (e.key.length === 1 && !e.altKey) {
      const i = typeahead(e.key);
      if (i >= 0 && options[i].value !== value) onChange(options[i].value);
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        const n = firstEnabled(active + 1, 1);
        if (n >= 0) setActive(n);
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        const n = firstEnabled(active - 1, -1);
        if (n >= 0) setActive(n);
        break;
      }
      case "Home":
        e.preventDefault();
        setActive(firstEnabled(0, 1));
        break;
      case "End":
        e.preventDefault();
        setActive(firstEnabled(options.length - 1, -1));
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        pick(active);
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        // Continue the tab order from the trigger, since the list is portalled.
        close();
        break;
      default:
        if (e.key.length === 1 && !e.altKey) {
          const i = typeahead(e.key);
          if (i >= 0) setActive(i);
        }
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`sel ${className ?? ""}`}
        data-size={size}
        data-open={open || undefined}
        data-empty={!selected || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        // The name carries the visible value too ("Project: All projects"), so a
        // speech-input user can say what they see (WCAG 2.5.3, axe label-content-name-mismatch).
        aria-label={ariaLabel ? triggerName(ariaLabel, selected ? textOf(selected) : placeholder, selected?.hint) : undefined}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        title={selected ? textOf(selected) : undefined}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onTriggerKey}
      >
        <span className="sel-value">{selected ? selected.label : placeholder}</span>
        {/* The space keeps the visible text "Atlas 4", matching the accessible name. */}
        {selected?.hint != null ? <>{" "}<span className="sel-hint">{selected.hint}</span></> : null}
        <svg className="sel-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && place
        ? createPortal(
            <ul
              ref={listRef}
              id={listId}
              role="listbox"
              tabIndex={-1}
              className="sel-list"
              data-size={size}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              style={{ left: place.left, minWidth: place.width, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight }}
              onKeyDown={onListKey}
            >
              {options.map((o, i) => (
                <li
                  key={o.value}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={o.value === value}
                  aria-disabled={o.disabled || undefined}
                  data-active={i === active || undefined}
                  className="sel-option"
                  onPointerMove={() => !o.disabled && i !== active && setActive(i)}
                  onClick={() => pick(i)}
                >
                  <span className="sel-check" aria-hidden="true">
                    {o.value === value ? (
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6">
                        <path d="m5 12 5 5 9-10" />
                      </svg>
                    ) : null}
                  </span>
                  <span className="sel-option-label">{o.label}</span>
                  {o.hint != null ? <span className="sel-option-hint">{o.hint}</span> : null}
                </li>
              ))}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}
