"use client";

// Keyboard shortcuts: the keys of the dashboard and the off switch of the single-key ones (lib/shortcuts.ts), for this browser only.
// It opens with "?" and from the search, in the middle of a wide window and as a sheet on a phone.

import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { Dialog, Switch } from "@dodd/ui";
import { useShellUI } from "@/components/shell/shell-context";
import { usePageLeft } from "@/components/shell/use-page-left";
import { SHORTCUTS_EVENT, setShortcutsOn, shortcutsOn } from "@/lib/shortcuts";
import { lastOutsideFocus } from "@/lib/use-modal-focus";

type Keys = [keys: string[], does: string, between?: string][];

const ALWAYS: Keys = [
  [["Ctrl K"], "Search everything (Cmd K on a Mac)"],
  [["Esc"], "Close what is open"],
];
/** The switch turns these off. The keys of a page act on that page only. */
const SINGLE: Keys = [
  [["?"], "Show this list"],
  [["n"], "Capture a note"],
  [["1", "7"], "Open a page of the menu, by its number", "to"],
  [["j", "k"], "Move through a list, as the arrows up and down do from a row", "and"],
  [["/"], "Search the list"],
  [["r"], "Library: read the list again"],
  [["m"], "Library: mark the open item read or unread"],
  [["e"], "Inbound: archive the open item"],
  [["o"], "Inbound: open the source of the open item"],
];

const List = ({ rows }: { rows: Keys }) => (
  <dl>
    {rows.map(([keys, does, between]) => (
      <div key={does}>
        <dt>{keys.map((key, i) => <span key={key}>{i ? ` ${between} ` : null}<kbd>{key}</kbd></span>)}</dt>
        <dd>{does}</dd>
      </div>
    ))}
  </dl>
);

function follow(change: () => void) {
  window.addEventListener(SHORTCUTS_EVENT, change);
  window.addEventListener("storage", change); // another tab changed it
  return () => {
    window.removeEventListener(SHORTCUTS_EVENT, change);
    window.removeEventListener("storage", change);
  };
}

export function ShortcutsDialog() {
  const { shortcutsOpen, closeShortcuts } = useShellUI();

  // A row of the search that opened it is gone by now: the focus goes back to what opened the search.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (shortcutsOpen) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const soon = setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) lastOutsideFocus()?.focus();
    });
    return () => clearTimeout(soon);
  }, [shortcutsOpen]);

  return shortcutsOpen ? <Open close={closeShortcuts} /> : null;
}

function Open({ close }: { close: () => void }) {
  // On until the browser's storage says otherwise: the server can't know.
  const on = useSyncExternalStore(follow, () => shortcutsOn(), () => true);
  const control = useId();
  usePageLeft(close);
  return (
    <Dialog id="shortcuts" className="dodd-shortcuts" title="Keyboard shortcuts" onClose={close}>
      <List rows={ALWAYS} />
      <h3>Single keys</h3>
      <div data-part="setting">
        <label htmlFor={control}>Single-key shortcuts</label>
        <Switch label="Single-key shortcuts" id={control} className="dodd-shortcuts-switch" checked={on} onChange={(e) => setShortcutsOn(e.target.checked)} />
      </div>
      <p>They never act while you type. This is kept in this browser only.</p>
      <List rows={SINGLE} />
    </Dialog>
  );
}
