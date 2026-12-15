"use client";
// The off switch for the single-key shortcuts (n, 1-6, j, k and the page keys; lib/shortcuts.ts). A per-browser
// preference: it is kept in this browser's storage, so it holds across reloads and restarts, not for the workspace.
import { useSyncExternalStore } from "react";
import { Text } from "@/components/primitives/text";
import { SHORTCUTS_EVENT, setShortcutsOn, shortcutsOn } from "@/lib/shortcuts";

function subscribe(onChange: () => void) {
  window.addEventListener(SHORTCUTS_EVENT, onChange);
  window.addEventListener("storage", onChange); // another tab changed it
  return () => {
    window.removeEventListener(SHORTCUTS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function ShortcutsSwitch() {
  // On until the browser's storage says otherwise (the server render cannot know).
  const on = useSyncExternalStore(subscribe, () => shortcutsOn(), () => true);
  return (
    <section className="ds-sec" aria-labelledby="ds-keys">
      <h2 id="ds-keys" className="ds-h">
        Keyboard
      </h2>
      <div className="ds-keys">
        <label className="ds-keys-switch">
          <input type="checkbox" role="switch" checked={on} onChange={(e) => setShortcutsOn(e.target.checked)} />
          <span>Single-key shortcuts</span>
        </label>
        <Text role="meta" tone="muted">
          <b>n</b> opens Quick capture, <b>1</b> to <b>6</b> go to a destination, and <b>j</b> and <b>k</b> move through a list. They never act while you type in a field. This setting is kept in this browser only; Ctrl K and Esc always work.
        </Text>
      </div>
    </section>
  );
}
