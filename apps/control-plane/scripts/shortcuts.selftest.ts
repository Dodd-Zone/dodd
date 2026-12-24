// Self-test: the single-key shortcut switch (lib/shortcuts.ts; WCAG 2.1.4, backlog V60-40).
// Checks:
//   - the shortcuts are on by default; the switch is kept in the browser's storage, so a new read (a reload)
//     finds it off, and turning it on again clears it; blocked storage never throws;
//   - a plain key may act only when the shortcuts are on, nothing handled it, no modifier is held and the
//     focus is not in a field (the "never while typing" rule); the switch turns every one of them off;
//   - every place that handles a single key goes through the switch: the shell (n, 1-7), the
//     Inbound board (j, k, e, o) and the Library (j, k, r, /, m); Enter and Escape are not single-character
//     shortcuts and keep working in the last two.
// Run: node --import tsx scripts/shortcuts.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isTypingTarget, pageKeyAllowed, setShortcutsOn, SHORTCUTS_KEY, shortcutsOn, singleKeyAllowed, type KeyStorage } from "../lib/shortcuts";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
  }
};

/** A browser's storage: what survives a reload is this object. */
function memoryStorage(): KeyStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, String(v)), removeItem: (k) => void data.delete(k) };
}
const blocked: KeyStorage = {
  getItem() { throw new Error("blocked"); },
  setItem() { throw new Error("blocked"); },
  removeItem() { throw new Error("blocked"); },
};

check("on by default; off persists across a reload; on again clears it", () => {
  const storage = memoryStorage();
  assert.equal(shortcutsOn(storage), true, "default");
  setShortcutsOn(false, storage);
  assert.equal(storage.data.get(SHORTCUTS_KEY), "off");
  assert.equal(shortcutsOn(storage), false, "a later read (a reload) sees it off");
  setShortcutsOn(true, storage);
  assert.equal(storage.data.has(SHORTCUTS_KEY), false);
  assert.equal(shortcutsOn(storage), true);
});

check("blocked storage does not throw and the choice holds for the page", () => {
  assert.doesNotThrow(() => setShortcutsOn(false, blocked));
  assert.equal(shortcutsOn(blocked), false);
  setShortcutsOn(true, blocked);
  assert.equal(shortcutsOn(blocked), true);
});

check("storage that reads but will not write: turning the switch off still turns the shortcuts off", () => {
  const readOnly: KeyStorage = { getItem: () => null, setItem() { throw new Error("full"); }, removeItem() { throw new Error("full"); } };
  assert.equal(shortcutsOn(readOnly), true);
  setShortcutsOn(false, readOnly);
  assert.equal(shortcutsOn(readOnly), false, "the choice the storage refused still holds");
  setShortcutsOn(true, readOnly);
  assert.equal(shortcutsOn(readOnly), true);
  const storage = memoryStorage();
  setShortcutsOn(false, storage);
  assert.equal(shortcutsOn(readOnly), true, "another storage is not affected");
});

check("a plain key acts only outside fields, with no modifier, when nothing handled it and the switch is on", () => {
  const storage = memoryStorage();
  const body = { tagName: "BODY" };
  assert.equal(singleKeyAllowed({ target: body }, storage), true);
  for (const target of [{ tagName: "INPUT" }, { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
    assert.equal(isTypingTarget(target), true, target.tagName);
    assert.equal(singleKeyAllowed({ target }, storage), false, `typing in ${target.tagName}`);
  }
  assert.equal(singleKeyAllowed({ target: { tagName: "BUTTON" } }, storage), true, "a button is not a field");
  for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) assert.equal(singleKeyAllowed({ target: body, [mod]: true }, storage), false, mod);
  assert.equal(singleKeyAllowed({ target: body, defaultPrevented: true }, storage), false);
  setShortcutsOn(false, storage);
  assert.equal(singleKeyAllowed({ target: body }, storage), false, "switched off");
  assert.equal(singleKeyAllowed({ target: null }, storage), false, "switched off, no target");
});

check("a page's keys: letters follow the switch, Enter and Escape stay, none is taken from a field", () => {
  const storage = memoryStorage();
  const body = { tagName: "BODY" };
  const input = { tagName: "INPUT" };
  assert.equal(pageKeyAllowed({ key: "j", target: body }, storage), true);
  assert.equal(pageKeyAllowed({ key: "j", target: body, defaultPrevented: true }, storage), false, "a letter another handler took");
  assert.equal(pageKeyAllowed({ key: "Enter", target: input }, storage), false, "Enter in a field");
  assert.equal(pageKeyAllowed({ key: "Escape", target: body, ctrlKey: true }, storage), false, "a modified Escape");
  const inDialog = { tagName: "DIV", closest: (s: string) => (s === ".modal-backdrop" ? {} : null) };
  for (const key of ["e", "Enter", "Escape"]) assert.equal(pageKeyAllowed({ key, target: inDialog }, storage), false, `${key} in a dialog above the page`);
  setShortcutsOn(false, storage);
  assert.equal(pageKeyAllowed({ key: "j", target: body }, storage), false, "a letter, switched off");
  assert.equal(pageKeyAllowed({ key: "/", target: body }, storage), false, "/, switched off");
  assert.equal(pageKeyAllowed({ key: "Enter", target: body }, storage), true, "Enter, switched off");
  assert.equal(pageKeyAllowed({ key: "Escape", target: body }, storage), true, "Escape, switched off");
});

const src = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

check("every single-key handler goes through the switch", () => {
  const shell = src("components/shell/Shell.tsx");
  assert.match(shell, /singleKeyAllowed\(e\)[\s\S]{0,200}e\.key === "n"/, "shell: n and 1-7");
  assert.match(shell, /singleKeyAllowed\(e\)[\s\S]{0,300}e\.key === "\?"/, "shell: ?");
  // Only a single-character key is gated: Enter (opens a row) and Escape keep working with the switch off.
  // Inbound and Library gate through pageKeyAllowed (checked above), so Enter and Escape keep working with the switch off.
  assert.match(src("components/inbound/InboundRecordPanel.tsx"), /if \(!pageKeyAllowed\(e\) \|\| e\.repeat\) return;/, "inbound: e, o");
  assert.match(src("components/library/LibraryList.tsx"), /e\.key !== "r" \|\| !pageKeyAllowed\(e\)\) return;/, "library: r");
  assert.match(src("components/page/use-search-focus.ts"), /e\.key !== "\/" .*!pageKeyAllowed\(e\)\) return;/, "every list: /");
  assert.match(src("components/page/use-list-steps.ts"), /: !singleKeyAllowed\(e\)\) return;/, "every list: j, k");
  assert.match(src("components/library/DocumentPanel.tsx"), /if \(!pageKeyAllowed\(e\)\) return;/, "library: m");
});

check("the switch is in the list of keyboard shortcuts", () => {
  assert.match(src("components/shell/ShortcutsDialog.tsx"), /<Switch label="Single-key shortcuts"[^\n]*setShortcutsOn\(e\.target\.checked\)/);
});

console.log(`\nshortcuts selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
