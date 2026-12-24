"use client";

// A text field with suggestions, in place of <input list> + <datalist>, whose
// suggestion list the browser draws in its own style.
//
// You type whatever you like; the list only offers. The parent says which part
// of the text the suggestions are for (`queryOf`: the whole text, the last
// comma-separated word, the @project token being typed) and how a choice goes
// back into the text (`apply`). Keys: Down and Up move through the list (Down
// opens it), Enter takes the highlighted suggestion (and otherwise does what it
// always did, such as add a task), Escape closes the list (and otherwise leaves
// the field), Tab closes it. The list is portalled to <body>, fixed, so no
// scrolling panel clips it.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useCloseRequest } from "@dodd/ui";

export interface Suggestion {
  value: string;
  /** A short note on the right: a group, a count. */
  hint?: string;
}

const MAX = 8;
const GAP = 4;

interface Place {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

export function Combobox({
  value,
  onChange,
  options,
  queryOf = (v) => v,
  apply = (_v, s) => s.value,
  onKeyDown,
  className,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  options: Suggestion[];
  /** The text the suggestions are for, or null for none (list closed). */
  queryOf?: (value: string) => string | null;
  /** The new text when a suggestion is taken. */
  apply?: (value: string, s: Suggestion) => string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "list">) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const [place, setPlace] = useState<Place | null>(null);

  const query = focused ? queryOf(value) : null;
  const shown = useMemo(() => {
    if (query === null) return [];
    const q = query.trim().toLowerCase();
    const hit = options.filter((o) => o.value.toLowerCase().includes(q) && o.value.toLowerCase() !== q);
    // Those that start with what was typed come first.
    return hit.sort((a, b) => Number(b.value.toLowerCase().startsWith(q)) - Number(a.value.toLowerCase().startsWith(q))).slice(0, MAX);
  }, [query, options]);
  const open = shown.length > 0 && !dismissed;
  useCloseRequest(open, () => setDismissed(true));

  const placeList = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const want = MAX * 34 + 12;
    const up = vh - r.bottom < want + 12 && r.top > want;
    const width = Math.max(r.width, 200);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPlace(up ? { left, width, bottom: vh - r.top + GAP } : { left, width, top: r.bottom + GAP });
  }, []);

  useEffect(() => {
    if (!open) return;
    placeList();
    const move = () => placeList();
    window.addEventListener("resize", move);
    window.addEventListener("scroll", move, true);
    return () => {
      window.removeEventListener("resize", move);
      window.removeEventListener("scroll", move, true);
    };
  }, [open, placeList, value]);

  useEffect(() => {
    setActive(-1);
  }, [query]);

  const take = (s: Suggestion) => {
    onChange(apply(value, s));
    setDismissed(false);
    setActive(-1);
    inputRef.current?.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (open && !e.ctrlKey && !e.metaKey) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setActive((a) => (e.key === "ArrowDown" ? Math.min(shown.length - 1, a + 1) : Math.max(0, a - 1)));
        return;
      }
      if (e.key === "Enter" && active >= 0) {
        e.preventDefault();
        e.stopPropagation();
        take(shown[active]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(true);
        return;
      }
    }
    if (e.key === "ArrowDown" && dismissed && shown.length) {
      e.preventDefault();
      setDismissed(false);
      return;
    }
    onKeyDown?.(e);
  };

  return (
    <>
      <input
        {...rest}
        ref={inputRef}
        className={className}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          setDismissed(false);
          onChange(e.target.value);
        }}
        onFocus={(e) => {
          setFocused(true);
          rest.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          setDismissed(false);
          rest.onBlur?.(e);
        }}
        onKeyDown={onKey}
      />
      {open && place
        ? createPortal(
            <ul
              id={listId}
              role="listbox"
              className="sel-list cb-list"
              style={{ left: place.left, minWidth: place.width, top: place.top, bottom: place.bottom }}
              // A press on a suggestion must not blur the field first.
              onMouseDown={(e) => e.preventDefault()}
            >
              {shown.map((s, i) => (
                <li
                  key={s.value}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active || undefined}
                  className="sel-option"
                  onPointerMove={() => i !== active && setActive(i)}
                  onClick={() => take(s)}
                >
                  <span className="sel-option-label">{s.value}</span>
                  {s.hint ? <span className="sel-option-hint">{s.hint}</span> : null}
                </li>
              ))}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}
