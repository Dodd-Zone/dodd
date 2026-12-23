"use client";

// Ctrl-K palette (Mission Board kit): one box to run a command, jump to a
// page, open a task, or open any Library item. Contract hooks preserved:
//   #palette / #palette-input / #palette-results / .palette-result.active
// Prefixes narrow the search: "#" tasks only, ">" commands only. Library items
// rank by title prefix > title includes > slug > id, as before.

import { useEffect, useMemo, useRef, useState, useCallback, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { getItems } from "@/lib/api-client";
import { listOpenTasks, type Task } from "@/lib/tasks-client";
import { KindChip } from "@/components/ui/Chips";
import { useShellUI } from "@/components/shell/shell-context";
import { useModalFocus } from "@/lib/use-modal-focus";
import { leave } from "@/components/shell/leave-guard";
import { navigating } from "@/components/shell/navigating";
import type { NavPage } from "@/lib/nav";
import type { Item } from "@/lib/types";

type Group = "Commands" | "Go to" | "Tasks" | "Library";

interface Entry {
  key: string;
  group: Group;
  label: string;
  /** Right-aligned context: a status, a path, a kind. */
  hint?: ReactNode;
  /** One or two characters in the leading square. */
  glyph?: string;
  /** A shortcut that does the same thing outside the palette. */
  kbd?: string;
  /** Library items show their kind chip instead of a glyph. */
  item?: Item;
  run: () => void;
}

function rankItems(pool: Item[], query: string): Item[] {
  const n = query.toLowerCase().trim();
  if (!n) return [...pool].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 8);
  const scored: { it: Item; score: number }[] = [];
  for (const it of pool) {
    const title = (it.title || "").toLowerCase();
    const id = (it.id || "").toLowerCase();
    const slug = (it.slug || it.session || "").toLowerCase();
    let score = 0;
    if (title.startsWith(n)) score += 1000;
    else if (title.includes(n)) score += 500;
    if (slug.includes(n)) score += 300;
    if (id.includes(n)) score += 100;
    if (score) scored.push({ it, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.it.mtime || 0) - (a.it.mtime || 0));
  return scored.slice(0, 20).map((s) => s.it);
}

const matches = (q: string, ...fields: (string | undefined)[]) => !q || fields.some((f) => (f || "").toLowerCase().includes(q));

export function Palette({ nav = [] }: { nav?: NavPage[] }) {
  const { paletteOpen, closePalette, openCapture, openFeedback } = useShellUI();
  const router = useRouter();
  const [pool, setPool] = useState<Item[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useModalFocus<HTMLDivElement>(paletteOpen, closePalette);

  // Library items load once; open tasks reload on every open (they change).
  useEffect(() => {
    if (!paletteOpen || pool.length) return;
    let cancelled = false;
    setLoadingItems(true);
    getItems({ view: "all" })
      .then((d) => { if (!cancelled) setPool(d.items); })
      .catch(() => { if (!cancelled) setPool([]); })
      .finally(() => { if (!cancelled) setLoadingItems(false); });
    return () => { cancelled = true; };
  }, [paletteOpen, pool.length]);

  useEffect(() => {
    if (!paletteOpen) return;
    let cancelled = false;
    setLoadingTasks(true);
    listOpenTasks()
      .then((r) => { if (!cancelled) setTasks(r.tasks); })
      .catch(() => { if (!cancelled) setTasks([]); })
      .finally(() => { if (!cancelled) setLoadingTasks(false); });
    return () => { cancelled = true; };
  }, [paletteOpen]);

  useEffect(() => {
    if (paletteOpen) {
      setQuery("");
      setCursor(0);
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [paletteOpen]);

  const go = useCallback(
    (href: string) => {
      closePalette();
      leave(() => {
        navigating(href);
        router.push(href);
      });
    },
    [closePalette, router],
  );

  const entries = useMemo<Entry[]>(() => {
    const raw = query.trim();
    const only = raw.startsWith("#") ? "tasks" : raw.startsWith(">") ? "commands" : null;
    const q = (only ? raw.slice(1) : raw).trim().toLowerCase();
    const out: Entry[] = [];
    if (only !== "tasks") {
      const commands: Entry[] = [
        {
          key: "cmd:capture",
          group: "Commands",
          label: "Capture a new item",
          glyph: ">",
          kbd: "N",
          run: () => {
            closePalette();
            openCapture();
          },
        },
        { key: "cmd:task", group: "Commands", label: "Create task", glyph: ">", run: () => go("/tasks?create=1") },
        {
          key: "cmd:feedback",
          group: "Commands",
          label: "Feedback",
          glyph: ">",
          run: () => {
            closePalette();
            openFeedback();
          },
        },
        { key: "cmd:activity", group: "Commands", label: "See what happened today", glyph: ">", run: () => go("/activity?days=1") },
      ];
      out.push(...commands.filter((c) => matches(q, c.label)));
    }
    if (!only) {
      out.push(
        ...nav
          .filter((p) => matches(q, p.name, p.label, p.id))
          .map((p) => ({ key: `go:${p.id}`, group: "Go to" as const, label: p.name ?? p.label, glyph: "g", kbd: p.num || undefined, run: () => go(p.href) })),
      );
    }
    if (only !== "commands") {
      const ts = tasks.filter((t) => matches(q, t.title, t.id, t.project)).slice(0, only === "tasks" ? 30 : q ? 8 : 4);
      out.push(
        ...ts.map((t) => ({
          key: `task:${t.id}`,
          group: "Tasks" as const,
          label: `${t.id} ${t.title}`,
          glyph: "#",
          hint: t.status,
          run: () => go(`/tasks?task=${encodeURIComponent(t.id)}`),
        })),
      );
    }
    if (!only) {
      out.push(
        ...rankItems(pool, q).map((it) => ({
          key: `item:${it.id}`,
          group: "Library" as const,
          label: it.title || it.id,
          item: it,
          hint: it.id,
          run: () => go(it.kind === "roadmap" && it.slug ? `/roadmaps/${encodeURIComponent(it.slug)}` : `/library?item=${encodeURIComponent(it.id)}`),
        })),
      );
    }
    return out;
  }, [query, nav, tasks, pool, go, closePalette, openCapture, openFeedback]);

  useEffect(() => {
    setCursor((c) => Math.min(c, Math.max(0, entries.length - 1)));
  }, [entries.length]);

  const prefix = query.trim()[0];
  const loading = prefix !== ">" && (loadingTasks || (prefix !== "#" && loadingItems));
  useEffect(() => {
    if (!paletteOpen || !query.trim() || loading) {
      setMatchCount(null);
      return;
    }
    const timer = setTimeout(() => setMatchCount(entries.length), 200);
    return () => clearTimeout(timer);
  }, [paletteOpen, query, entries.length, loading]);

  if (!paletteOpen) return null;

  const optionId = (i: number) => `palette-option-${i}`;
  const currentOption = entries[cursor] ? optionId(cursor) : undefined;
  const onResultKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!entries.length) return;
      const next = Math.max(0, Math.min(entries.length - 1, cursor + (e.key === "ArrowDown" ? 1 : -1)));
      setCursor(next);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      entries[cursor]?.run();
    }
  };
  let lastGroup: Group | null = null;
  return (
    <div
      id="palette"
      ref={dialogRef}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Search and commands"
      onClick={(e) => {
        if (e.target === e.currentTarget) closePalette();
      }}
    >
      <div className="modal palette">
        <div className="palette-head">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            id="palette-input"
            ref={inputRef}
            className="palette-input"
            placeholder="Search, jump, or run a command"
            aria-label="Search, jump to a page, open a task, or run a command"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={currentOption}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={onResultKey}
          />
          <span className="palette-prefixes"># tasks · &gt; commands</span>
        </div>
        <div id="palette-results" className="palette-results" role="listbox" aria-label="Results" tabIndex={0} aria-activedescendant={currentOption} onKeyDown={onResultKey}>
          {entries.map((en, i) => {
            const header = en.group !== lastGroup ? en.group : null;
            lastGroup = en.group;
            return (
              <div key={en.key}>
                {header && <div className="palette-group">{header}</div>}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === cursor}
                  className={`palette-result ${i === cursor ? "active" : ""}`}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => en.run()}
                >
                  {en.item ? <KindChip kind={en.item.kind} /> : <span className="pr-glyph">{en.glyph}</span>}
                  <span className="pr-label">{en.label}</span>
                  {en.hint && <span className="pr-path">{en.hint}</span>}
                  {en.kbd && <kbd className="pr-kbd">{en.kbd}</kbd>}
                </div>
              </div>
            );
          })}
        </div>
        <div role="status" aria-live="polite" className={matchCount === 0 && !entries.length ? "palette-empty" : "sr-only"}>
          {matchCount === 0 ? "No matches. Try fewer words, or # to search tasks." : null}
          {matchCount ? `${matchCount} ${matchCount === 1 ? "match" : "matches"}` : null}
        </div>
        <div className="palette-footer">
          <span>
            <kbd className="kbd">Up</kbd> <kbd className="kbd">Down</kbd> to move
          </span>
          <span>
            <kbd className="kbd">Enter</kbd> to open
          </span>
          <span>
            <kbd className="kbd">Esc</kbd> to close
          </span>
        </div>
      </div>
    </div>
  );
}
