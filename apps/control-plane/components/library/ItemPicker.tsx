"use client";

// Pick a Library item by typing part of its title or path: the search box
// behind "Link to…" and "Link from…" in the inbox editor. Up / Down move,
// Enter picks, Escape closes.

import { useEffect, useMemo, useRef, useState } from "react";
import { getItems } from "@/lib/api-client";
import { KindDot } from "@/components/ui/Chips";
import type { Item } from "@/lib/types";

let cache: Item[] | null = null;

export function ItemPicker({
  label,
  exclude = [],
  onPick,
  onClose,
}: {
  label: string;
  exclude?: string[];
  onPick: (item: Item) => void;
  onClose: () => void;
}) {
  const [pool, setPool] = useState<Item[] | null>(cache);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    if (cache) return;
    getItems({ view: "all" })
      .then((d) => {
        cache = d.items;
        setPool(d.items);
      })
      .catch(() => setPool([]));
  }, []);

  const results = useMemo(() => {
    const skip = new Set(exclude);
    const n = q.trim().toLowerCase();
    const rows = (pool ?? []).filter((it) => !skip.has(it.id));
    if (!n) return rows.sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 8);
    const terms = n.split(/\s+/);
    return rows
      .filter((it) => terms.every((t) => `${it.title} ${it.id}`.toLowerCase().includes(t)))
      .sort((a, b) => Number(b.title.toLowerCase().startsWith(n)) - Number(a.title.toLowerCase().startsWith(n)) || (b.mtime || 0) - (a.mtime || 0))
      .slice(0, 12);
  }, [pool, q, exclude]);

  useEffect(() => setCursor(0), [q]);

  return (
    <div className="ip" role="dialog" aria-label={label}>
      <input
        ref={inputRef}
        className="ip-input"
        placeholder={label}
        aria-label={label}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setCursor((c) => Math.min(results.length - 1, c + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setCursor((c) => Math.max(0, c - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (results[cursor]) onPick(results[cursor]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <ul className="ip-list" role="listbox">
        {pool === null ? <li className="ip-empty">Loading the Library…</li> : null}
        {pool !== null && results.length === 0 ? <li className="ip-empty">Nothing matches.</li> : null}
        {results.map((it, i) => (
          <li
            key={it.id}
            role="option"
            aria-selected={i === cursor}
            className="ip-option"
            data-active={i === cursor || undefined}
            onMouseEnter={() => setCursor(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(it)}
          >
            <KindDot kind={it.kind} />
            <span className="ip-title">{it.title || it.id}</span>
            <span className="ip-id">{it.id}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn tiny secondary ip-close" onClick={onClose}>
        Cancel
      </button>
    </div>
  );
}
