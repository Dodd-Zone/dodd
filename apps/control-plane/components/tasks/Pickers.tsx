"use client";

// The task panel's label and project fields.
//
// LabelInput: the labels as chips with an x, and a field to type a new one.
// Typing offers the labels already in use that contain the text; Enter or a
// comma takes the highlighted one, or makes a new label of the text.
// Backspace in an empty field removes the last chip. Each change saves at once.
//
// ProjectPicker: the task's project as a chip (name and key), and a field that
// finds a project by name or key. When nothing matches, the list's last entry
// is "Add project", which opens the new-project dialog with the name filled in.
//
// Both draw their list like the Combobox (portalled to <body>, fixed), with
// the same keys: Down and Up move, Enter takes, Escape closes.

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui/Icon";
import type { ProjectChoice } from "@/lib/tasks-client";

interface Option {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  /** An action row ("Add project", "Create label"), styled apart. */
  action?: boolean;
}

/** The open list under a field. */
function useSuggest(anchor: React.RefObject<HTMLElement | null>, open: boolean) {
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const placeList = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const want = 8 * 34 + 12;
    const up = vh - r.bottom < want + 12 && r.top > want;
    const width = Math.max(r.width, 220);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPlace(up ? { left, width, bottom: vh - r.top + 4 } : { left, width, top: r.bottom + 4 });
  }, [anchor]);
  useEffect(() => {
    if (!open) return;
    placeList();
    window.addEventListener("resize", placeList);
    window.addEventListener("scroll", placeList, true);
    return () => {
      window.removeEventListener("resize", placeList);
      window.removeEventListener("scroll", placeList, true);
    };
  }, [open, placeList]);
  return place;
}

function SuggestList({ id, options, active, setActive, onTake, place }: {
  id: string;
  options: Option[];
  active: number;
  setActive: (i: number) => void;
  onTake: (o: Option) => void;
  place: { left: number; width: number; top?: number; bottom?: number };
}) {
  return createPortal(
    <ul
      id={id}
      role="listbox"
      className="sel-list cb-list"
      style={{ left: place.left, minWidth: place.width, top: place.top, bottom: place.bottom }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {options.map((o, i) => (
        <li
          key={o.id}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          data-active={i === active || undefined}
          className="sel-option"
          data-action={o.action || undefined}
          onPointerMove={() => i !== active && setActive(i)}
          onClick={() => onTake(o)}
        >
          <span className="sel-option-label">{o.label}</span>
          {o.hint ? <span className="sel-option-hint">{o.hint}</span> : null}
        </li>
      ))}
    </ul>,
    document.body,
  );
}

/** Keys shared by both fields. Returns true when the key was used. */
function listKeys(e: KeyboardEvent<HTMLInputElement>, n: number, active: number, setActive: (f: (a: number) => number) => void, take: () => void, close: () => void): boolean {
  if (!n) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    setActive((a) => (e.key === "ArrowDown" ? Math.min(n - 1, a + 1) : Math.max(0, a - 1)));
    return true;
  }
  if (e.key === "Enter" && active >= 0) {
    e.preventDefault();
    take();
    return true;
  }
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    close();
    return true;
  }
  return false;
}

const clean = (s: string) => s.trim().replace(/^#/, "").replace(/,/g, "").replace(/\s+/g, "-").slice(0, 40);

export function LabelInput({ value: saved, options, onChange, disabled }: {
  value: string[];
  /** Labels already in use, most used first. */
  options: string[];
  onChange: (labels: string[]) => void;
  disabled?: boolean;
}) {
  // Its own copy, so a second label added before the first save returns
  // builds on the first; the saved list replaces it when it changes.
  const [value, setValue] = useState(saved);
  const savedKey = saved.join("\n");
  useEffect(() => setValue(savedKey ? savedKey.split("\n") : []), [savedKey]);
  const change = (next: string[]) => {
    setValue(next);
    onChange(next);
  };
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [closed, setClosed] = useState(false);

  const shown = useMemo<Option[]>(() => {
    const q = clean(text).toLowerCase();
    const hits = options.filter((l) => !value.includes(l) && (!q || l.toLowerCase().includes(q)));
    hits.sort((a, b) => Number(b.toLowerCase().startsWith(q)) - Number(a.toLowerCase().startsWith(q)));
    const out: Option[] = hits.slice(0, 8).map((l) => ({ id: l, label: `#${l}` }));
    if (q && !options.some((l) => l.toLowerCase() === q) && !value.some((l) => l.toLowerCase() === q)) {
      out.push({ id: `new:${clean(text)}`, label: <>Create label <b>#{clean(text)}</b></>, action: true });
    }
    return out;
  }, [text, options, value]);
  const open = focused && !closed && shown.length > 0;
  const place = useSuggest(box, open);
  useEffect(() => setActive(shown.length && clean(text) ? 0 : -1), [text, shown.length]);

  const add = (label: string) => {
    const l = clean(label);
    setText("");
    if (!l || value.includes(l)) return;
    change([...value, l]);
  };
  const take = (o: Option) => add(o.id.startsWith("new:") ? o.id.slice(4) : o.id);

  return (
    <div ref={box} className="tk-tags" data-focus={focused || undefined} onClick={() => { setClosed(false); input.current?.focus(); }}>
      {value.map((l) => (
        <span key={l} className="tk-tag">
          <span className="tk-tag-text" title={`#${l}`}>#{l}</span>
          <button type="button" aria-label={`Remove label ${l}`} disabled={disabled} onClick={(e) => { e.stopPropagation(); change(value.filter((x) => x !== l)); }}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ))}
      <input
        ref={input}
        value={text}
        disabled={disabled}
        placeholder={value.length ? "" : "add a label"}
        aria-label="Add a label"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          setClosed(false);
          // A comma ends a label; a pasted "a, b, c" adds each one.
          const parts = e.target.value.split(",");
          const rest = parts.pop() ?? "";
          if (parts.length) {
            const next = [...value];
            for (const p of parts.map(clean)) if (p && !next.includes(p)) next.push(p);
            if (next.length !== value.length) change(next);
          }
          setText(rest);
        }}
        onFocus={() => setFocused(true)}
        // A click opens the list again after Escape or the new-project dialog closed it
        // (focus may already be here, so onFocus does not fire).
        onPointerDown={() => setClosed(false)}
        onBlur={() => {
          setFocused(false);
          if (clean(text)) add(text);
        }}
        onKeyDown={(e) => {
          if (open && listKeys(e, shown.length, active, setActive, () => take(shown[active]), () => setClosed(true))) return;
          if (e.key === "Enter") {
            e.preventDefault();
            add(text);
          } else if (e.key === "Backspace" && !text && value.length) {
            change(value.slice(0, -1));
          }
        }}
      />
      {open && place ? <SuggestList id={listId} options={shown} active={active} setActive={setActive} onTake={take} place={place} /> : null}
    </div>
  );
}

export function ProjectDot({ color }: { color?: string }) {
  return <span className="tk-pdot" style={color ? { background: color } : undefined} aria-hidden="true" />;
}

export function ProjectPicker({ value, projects, onChange, onAdd, disabled }: {
  value: string | undefined;
  projects: ProjectChoice[];
  onChange: (project: string | null) => void;
  /** "Add project" with the text typed so far. */
  onAdd: (name: string) => void;
  disabled?: boolean;
}) {
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(-1);
  const [closed, setClosed] = useState(false);
  const current = projects.find((p) => p.value === value);

  const shown = useMemo<Option[]>(() => {
    const q = text.trim().replace(/^@/, "").toLowerCase();
    const hits = projects.filter((p) => p.value !== value && (!q || p.name.toLowerCase().includes(q) || p.value.toLowerCase().includes(q)));
    const rank = (p: ProjectChoice) => (p.value.toLowerCase() === q ? 0 : p.name.toLowerCase().startsWith(q) || p.value.toLowerCase().startsWith(q) ? 1 : 2) + (p.group === "project" ? 0 : 3);
    hits.sort((a, b) => rank(a) - rank(b));
    const out: Option[] = hits.slice(0, 8).map((p) => ({
      id: p.value,
      label: <><ProjectDot color={p.color} />{p.name}</>,
      hint: p.group === "project" ? p.value : "not in the settings",
    }));
    const exact = projects.some((p) => p.name.toLowerCase() === q || p.value.toLowerCase() === q);
    if (q && !exact) out.push({ id: "add", label: <><Icon name="plus" size={14} /> Add project <b>{text.trim()}</b></>, action: true });
    else if (!q) out.push({ id: "add", label: <><Icon name="plus" size={14} /> Add a new project</>, action: true });
    return out;
  }, [text, projects, value]);
  const open = focused && !closed && shown.length > 0;
  const place = useSuggest(box, open);
  useEffect(() => setActive(text.trim() && shown.length ? 0 : -1), [text, shown.length]);

  const take = (o: Option) => {
    setText("");
    if (o.id === "add") {
      // Closed until you type again: the dialog hands focus back here when it closes.
      setClosed(true);
      input.current?.blur();
      onAdd(text.trim());
    } else onChange(o.id);
  };

  return (
    <div ref={box} className="tk-tags tk-project" data-focus={focused || undefined} onClick={() => { setClosed(false); input.current?.focus(); }}>
      {value ? (
        <span className="tk-tag" title={current?.group === "project" ? `${current.name} (${current.value})` : `${value}: not a project in the task settings`}>
          <ProjectDot color={current?.color} />
          <span className="tk-tag-text">{current?.name ?? value}</span>
          {current?.group === "project" ? <em>{current.value}</em> : null}
          <button type="button" aria-label="Remove the project" disabled={disabled} onClick={(e) => { e.stopPropagation(); onChange(null); }}>
            <Icon name="x" size={12} />
          </button>
        </span>
      ) : null}
      <input
        ref={input}
        value={text}
        disabled={disabled}
        placeholder={value ? "change" : "find or add a project"}
        aria-label="Project"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        onChange={(e) => {
          setClosed(false);
          setText(e.target.value);
        }}
        onFocus={() => setFocused(true)}
        // A click opens the list again after Escape or the new-project dialog closed it
        // (focus may already be here, so onFocus does not fire).
        onPointerDown={() => setClosed(false)}
        onBlur={() => {
          setFocused(false);
          setText("");
        }}
        onKeyDown={(e) => {
          if (open && listKeys(e, shown.length, active, setActive, () => take(shown[active]), () => setClosed(true))) return;
          // Enter before a row is highlighted (typed fast) takes the first one.
          if (e.key === "Enter" && text.trim() && shown.length) {
            e.preventDefault();
            take(shown[0]);
          } else if (e.key === "Backspace" && !text && value) onChange(null);
        }}
      />
      {open && place ? <SuggestList id={listId} options={shown} active={active} setActive={setActive} onTake={take} place={place} /> : null}
    </div>
  );
}
