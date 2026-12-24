"use client";

// Ctrl K (frame 0066): one box to find anything by its name, open a page or run a command. The pages and commands are
// known here; everything else is asked from the name index (GET /api/names, lib/names.ts). "#" narrows to tasks and ">"
// to commands. Styles: app/styles/dodd-palette.css. Contract hooks: #palette, #palette-input, #palette-results,
// #palette-option-<n>. Pinned by e2e/specs/13-palette.spec.mjs and 41-command-palette.spec.mjs.

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button, InlineAlert, Key, SearchField, useCloseRequest } from "@dodd/ui";
import type { IconName } from "@dodd/ui/icons";
import { Icon } from "@dodd/ui/icons/react";
import { leave } from "@/components/shell/leave-guard";
import { navigating } from "@/components/shell/navigating";
import { useShellUI } from "@/components/shell/shell-context";
import { toast } from "@/components/shell/ToastHost";
import { useNameSearch } from "@/components/shell/use-name-search";
import { fold, type NameHit, type NameKind } from "@/lib/names";
import { iconOf, type NavPage } from "@/lib/nav";
import { setShortcutsOn, shortcutsOn } from "@/lib/shortcuts";
import { useModalFocus } from "@/lib/use-modal-focus";

const KINDS: Record<NameKind, { label: string; icon: IconName }> = {
  task: { label: "Tasks", icon: iconOf("tasks") }, project: { label: "Projects", icon: iconOf("projects") }, mission: { label: "Missions", icon: iconOf("missions") },
  roadmap: { label: "Roadmaps", icon: iconOf("roadmaps") }, review: { label: "Review", icon: iconOf("review") }, library: { label: "Library", icon: iconOf("library") },
  lesson: { label: "Lessons", icon: iconOf("lessons") }, job: { label: "Jobs", icon: iconOf("jobs") }, session: { label: "Sessions", icon: iconOf("sessions") },
};

interface Entry {
  id: string;
  title: string;
  icon: IconName;
  /** A task's or project's key, before the title. */
  recordKey?: string;
  /** What else tells it apart, after the title. */
  hint?: string | null;
  /** A key that does the same outside the palette. */
  kbd?: string;
  run: () => void;
}
interface Group { label: string; entries: Entry[] }

const plain = (text: string) => fold(text).text;
const has = (query: string, ...fields: (string | undefined)[]) => !query || fields.some((f) => plain(f ?? "").includes(query));

/** What a hit shows beside its title. The index's hint is the key of a task or project, which stands before the title; any
 *  other stands after it, unless it only says the title again. */
function beside({ kind, hint, title }: NameHit): Pick<Entry, "recordKey" | "hint"> {
  if (kind === "task" || kind === "project") return { recordKey: hint ?? undefined };
  return hint === title ? {} : { hint };
}

export function Palette({ nav = [] }: { nav?: NavPage[] }) {
  const { paletteOpen } = useShellUI();
  // Nothing of one opening is left for the next: the words, the place in the list and what was found.
  return paletteOpen ? <Box nav={nav} /> : null;
}

function Box({ nav }: { nav: NavPage[] }) {
  const { closePalette, openCapture, openFeedback, openShortcuts } = useShellUI();
  const router = useRouter();
  const [query, setQuery] = useState("");
  // The row chosen with the arrows or the mouse. It stays chosen when an answer adds rows around it; new words forget it.
  const [picked, setPicked] = useState<string | null>(null);
  const [singleKeys] = useState(shortcutsOn);
  const [said, setSaid] = useState<string>("");
  const input = useRef<HTMLInputElement>(null);
  const dialog = useModalFocus<HTMLDivElement>(true, closePalette);
  useEffect(() => {
    const soon = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(soon);
  }, []);
  // The device's own Back closes it and stays on the page. So does another page under it, by a step in the history or a link.
  useCloseRequest(true, closePalette);
  const pathname = usePathname();
  const openedOn = useRef(pathname);
  useEffect(() => {
    if (pathname !== openedOn.current) closePalette();
  }, [pathname, closePalette]);
  useEffect(() => {
    // A step in the history can also change the page without its path: a tab of System, the open record.
    const from = location.pathname + location.search;
    const step = () => { if (location.pathname + location.search !== from) closePalette(); };
    window.addEventListener("popstate", step);
    return () => window.removeEventListener("popstate", step);
  }, [closePalette]);

  const raw = query.trimStart();
  const only = raw.startsWith("#") ? "task" : raw.startsWith(">") ? "command" : null;
  const words = (only ? raw.slice(1) : raw).trim();
  const q = plain(words);
  const names = useNameSearch(only === "command" ? "" : words, only === "task" ? "task" : undefined);

  const go = (href: string) => {
    closePalette();
    leave(() => {
      navigating(href);
      router.push(href);
    });
  };
  const then = (act: () => void) => () => {
    closePalette();
    act();
  };
  // The ids of commands and pages never meet: "feedback" names one of each.
  const commands: Entry[] = [
    { id: "cmd:capture", title: "Capture", icon: "plus", kbd: singleKeys ? "N" : undefined, run: then(() => openCapture()) },
    { id: "cmd:task", title: "Create task", icon: iconOf("tasks"), run: () => go("/tasks?create=1") },
    { id: "cmd:feedback", title: "Feedback", icon: iconOf("feedback"), run: then(openFeedback) },
    { id: "cmd:keylist", title: "Keyboard shortcuts", icon: "command", kbd: singleKeys ? "?" : undefined, run: then(openShortcuts) },
    {
      id: "cmd:keys", title: `Turn single-key shortcuts ${singleKeys ? "off" : "on"}`, icon: "command",
      run: then(() => {
        setShortcutsOn(!singleKeys);
        toast(`Single-key shortcuts are ${singleKeys ? "off" : "on"}`);
      }),
    },
  ];
  const pages: Entry[] = nav
    .filter((p) => has(q, p.name, p.label, p.id))
    .map((p) => ({ id: `go:${p.id}`, title: p.name ?? p.label, icon: p.icon, kbd: singleKeys ? p.num || undefined : undefined, run: () => go(p.href) }));

  const groups: Group[] = [
    // Without a word only the pages: the commands come with ">" or their name.
    { label: "Go to", entries: only ? [] : pages },
    { label: "Commands", entries: only === "task" || (!q && only !== "command") ? [] : commands.filter((c) => has(q, c.title)) },
    ...names.groups.map(({ kind, hits, total }) => ({
      label: total > hits.length ? `${KINDS[kind].label} · ${hits.length} of ${total}` : KINDS[kind].label,
      entries: hits.map((hit): Entry => ({ id: `${kind}:${hit.id}`, title: hit.title, icon: KINDS[kind].icon, ...beside(hit), run: () => go(hit.href) })),
    })),
  ].filter((g) => g.entries.length);
  const entries = groups.flatMap((g) => g.entries);
  const at = Math.max(0, entries.findIndex((e) => e.id === picked));

  // Enter before the answer is there opens the first of it: a record on the screen may be the answer to fewer letters.
  const [asked, setAsked] = useState<string | null>(null);
  useEffect(() => {
    if (asked === null || names.pending) return;
    setAsked(null);
    if (asked === query) entries[0]?.run();
  }); // eslint-disable-line react-hooks/exhaustive-deps -- each drawing, until the answer is there

  // Said once the typing rests, so that no count is read out for half a word.
  const count = entries.length;
  const settled = Boolean(raw) && !names.pending;
  const nothing = !q && only === "task" ? "Type a title, key or id." : names.error || names.unread.length ? "Nothing found in what can be searched." : "No matches. Try fewer words, or # to search tasks.";
  useEffect(() => {
    if (!settled) {
      setSaid("");
      return;
    }
    const timer = setTimeout(() => setSaid(count ? `${count} ${count === 1 ? "match" : "matches"}` : names.error ? "" : nothing), 200);
    return () => clearTimeout(timer);
  }, [settled, count, nothing, names.error, query]);

  const optionId = (i: number) => `palette-option-${i}`;
  const current = entries[at] ? optionId(at) : undefined;

  // New words or a new answer: the list shows the chosen row, the first one from its top.
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = at ? document.getElementById(optionId(at)) : null;
    if (row) row.scrollIntoView({ block: "nearest" });
    else if (list.current) list.current.scrollTop = 0;
  }, [query, names.groups]); // eslint-disable-line react-hooks/exhaustive-deps -- not on every move of the choice

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      // One press closes, as the foot says; the search field would only empty itself first.
      e.preventDefault();
      e.stopPropagation();
      closePalette();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!count) return;
      const next = Math.max(0, Math.min(count - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
      setPicked(entries[next].id);
      setAsked(null);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      // A chosen row, a page and a command need no answer: they are what they say.
      const here = entries[at];
      if (names.pending && !(here && (here.id === picked || pages.includes(here) || commands.includes(here)))) setAsked(query);
      else here?.run();
    }
  };
  let n = 0;
  return (
    <div
      id="palette" ref={dialog} className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Search and commands"
      onClick={(e) => { if (e.target === e.currentTarget) closePalette(); }}
    >
      <div className="dodd-palette">
        <div data-part="head">
          <SearchField
            ref={input} id="palette-input" label="Search everything, open a page or run a command" placeholder="Search everything"
            role="combobox" aria-expanded="true" aria-controls="palette-results" aria-activedescendant={current} autoComplete="off" spellCheck={false}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
              setAsked(null);
            }}
            onKeyDown={onKey}
          />
          <Button variant="quiet" aria-label="Esc, close the search" onClick={closePalette}>Esc</Button>
        </div>
        {/* A retry that works takes its alert away: the field gets the focus back. */}
        {names.error ? <InlineAlert tone="error" text={`The search can't be asked: ${names.error}`} onRetry={names.retry} focusAfter={input} /> : null}
        {names.unread.length ? (
          <InlineAlert tone="partial" text={`Some of this can't be searched: ${[...new Set(names.unread.map((u) => KINDS[u.source as NameKind]?.label ?? u.source))].join(", ")}`} sources={names.unread.map((u) => ({ name: KINDS[u.source as NameKind]?.label ?? u.source, reason: u.reason }))} onRetry={names.retry} focusAfter={input} />
        ) : null}
        <div ref={list} id="palette-results" role="listbox" aria-label="Results" tabIndex={0} aria-activedescendant={current} className="dodd-focus" onKeyDown={onKey}>
          {groups.map((group) => (
            <div key={group.label.split(" · ")[0]} role="group" aria-label={group.label}>
              <div data-part="group" aria-hidden="true">{group.label}</div>
              {group.entries.map((entry) => {
                const i = n++;
                return (
                  <div key={entry.id} id={optionId(i)} role="option" aria-selected={i === at} data-part="result" onMouseMove={() => setPicked(entry.id)} onClick={entry.run}>
                    <Icon name={entry.icon} />
                    {entry.recordKey ? <Key value={entry.recordKey} /> : null}
                    <span data-part="title" dir="auto">{entry.title}</span>
                    {entry.hint ? <span data-part="hint">{entry.hint}</span> : null}
                    {/* The key is for the eye: the option is called by what it does. */}
                    {entry.kbd ? <kbd aria-hidden="true">{entry.kbd}</kbd> : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div role="status" aria-live="polite" data-part={count ? "said" : "none"}>{raw && !names.pending ? said : names.pending && !count ? "Searching…" : ""}</div>
        <div data-part="foot" aria-hidden="true">
          <span data-part="keys"><Icon name="chevron-down" className="dodd-palette-up" /><Icon name="chevron-down" /></span>
          <span>move · Enter open · Esc close</span>
        </div>
      </div>
    </div>
  );
}
