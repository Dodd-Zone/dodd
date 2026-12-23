// Self-test: the single-key shortcut switch (lib/shortcuts.ts; WCAG 2.1.4, backlog V60-40).
// Checks:
//   - the shortcuts are on by default; the switch is kept in the browser's storage, so a new read (a reload)
//     finds it off, and turning it on again clears it; blocked storage never throws;
//   - a plain key may act only when the shortcuts are on, nothing handled it, no modifier is held and the
//     focus is not in a field (the "never while typing" rule); the switch turns every one of them off;
//   - j and k act only while focus is inside the agenda, and move from the row that has focus;
//   - every place that handles a single key goes through the switch: the shell (n, 1-7), Today (j, k), the
//     Inbound board (j, k, e, o) and the Library (j, k, r, /, m); Enter and Escape are not single-character
//     shortcuts and keep working in the last two.
// Run: node --import tsx scripts/shortcuts.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { focusWithin, isTypingTarget, pageKeyAllowed, setShortcutsOn, SHORTCUTS_KEY, shortcutsOn, singleKeyAllowed, stepAgenda, stepRow, type AgendaRow, type KeyStorage } from "../lib/shortcuts";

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

check("j and k act only while focus is inside the agenda", () => {
  const inside = { id: "row" };
  const outside = { id: "status" };
  const agenda = { contains: (n: unknown) => n === inside };
  assert.equal(focusWithin(agenda, inside), true);
  assert.equal(focusWithin(agenda, outside), false);
  assert.equal(focusWithin(agenda, null), false, "no focused element");
  assert.equal(focusWithin(null, inside), false, "no agenda mounted");
});

check("j and k move from the row that has focus, not from a stale selection", () => {
  assert.equal(stepRow(0, -1, 1, 8), 1, "Tab to row 0, j");
  assert.equal(stepRow(4, -1, 1, 8), 5, "Tab to row 4, j (not row 0)");
  assert.equal(stepRow(4, 0, -1, 8), 3, "k from the focused row");
  assert.equal(stepRow(-1, 2, 1, 8), 3, "focus not on a row: from the last selection");
  assert.equal(stepRow(-1, -1, 1, 8), 0, "nothing yet: the first row");
  assert.equal(stepRow(7, 7, 1, 8), 7, "stays in range at the end");
  assert.equal(stepRow(0, 0, -1, 8), 0, "stays in range at the start");
});

// The agenda as rendered: "Waiting or blocked" is a closed <details> after the open groups (rows 3 and 4 are inside it).
const agenda = (focus: number, closed = [3, 4]): AgendaRow[] => Array.from({ length: 5 }, (_, i) => ({ visible: !closed.includes(i), focused: i === focus }));

check("j and k walk the rows that are shown: a closed group is skipped, an opened one is walked", () => {
  assert.equal(stepAgenda(agenda(2), -1, 1), 2, "at the last shown row, j stays (not the top)");
  assert.equal(stepAgenda(agenda(1), -1, 1), 2);
  assert.equal(stepAgenda(agenda(2), -1, -1), 1);
  assert.equal(stepAgenda(agenda(-1), -1, 1), 0, "focus on a control, nothing selected: the first row");
  assert.equal(stepAgenda(agenda(2, []), -1, 1), 3, "opened group: its rows join the order");
  assert.equal(stepAgenda(agenda(3, []), -1, 1), 4, "focus on a row inside the opened group moves within it");
  assert.equal(stepAgenda(agenda(4, []), -1, -1), 3, "k from the opened group's last row");
  assert.equal(stepAgenda(agenda(4, []), -1, 1), 4, "end of the order: stays");
  assert.equal(stepAgenda(agenda(-1, [0, 1, 2, 3, 4]), -1, 1), null, "no row is shown: nothing to move to");
});

check("a view switch starts the keys afresh", () => {
  // After a switch the selection is -1 (TodayView), so a stale index from the old view cannot be the start.
  assert.equal(stepAgenda(agenda(-1), 2, 1), 2, "a stale selection of the old view (row 2) would step to the end");
  assert.equal(stepAgenda(agenda(-1), -1, 1), 0, "reset: the first row");
  assert.equal(stepAgenda(agenda(-1), 4, 1), 0, "a selection inside a now-closed group is not a start: the first row");
});

const src = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

check("every single-key handler goes through the switch", () => {
  const shell = src("components/shell/Shell.tsx");
  assert.match(shell, /singleKeyAllowed\(e\)[\s\S]{0,200}e\.key === "n"/, "shell: n and 1-7");
  const today = src("components/today/TodayView.tsx");
  assert.match(today, /!singleKeyAllowed\(e\)/, "today: switch");
  assert.match(today, /focusWithin\(\s*agendaRef\.current,\s*document\.activeElement\s*\)/, "today: j and k need focus in the agenda");
  assert.match(today, /stepAgenda\(/, "today: j and k step over the shown rows");
  assert.match(today, /closest\("details:not\(\[open\]\)"\)/, "today: a closed group's rows are not shown (a closed details keeps their boxes)");
  assert.match(today, /setView\(v\.id\);\s*setSel\(-1\)/, "today: a view switch clears the selection");
  assert.match(today, /<section\s+ref=\{agendaRef\}\s+className="s-section td-agenda"/, "today: the agenda is the focus region");
  // Only a single-character key is gated: Enter (opens a row) and Escape keep working with the switch off.
  // Inbound and Library gate through pageKeyAllowed (checked above), so Enter and Escape keep working with the switch off.
  assert.match(src("components/inbound/InboundBoard.tsx"), /if \(!pageKeyAllowed\(e\)\) return;/, "inbound: j, k, e, o");
  assert.match(src("components/library/LibraryList.tsx"), /if \(!pageKeyAllowed\(e\)\) return;/, "library: r, /");
  assert.match(src("components/library/DocumentPanel.tsx"), /if \(!pageKeyAllowed\(e\)\) return;/, "library: m");
});

check("the switch is on the System status page", () => {
  assert.match(src("app/status/page.tsx"), /<ShortcutsSwitch \/>/);
  assert.match(src("components/system/ShortcutsSwitch.tsx"), /setShortcutsOn\(e\.target\.checked\)/);
});

console.log(`\nshortcuts selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
