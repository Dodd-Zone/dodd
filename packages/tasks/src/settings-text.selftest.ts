// What a save of the task settings leaves of a settings.yaml that a person wrote, on made-up workspaces: comments, blank lines,
// the order of keys, unknown keys and line ends stay, and a file without comments looks as if it were written whole.
//
//   node --import tsx src/settings-text.selftest.ts      (from packages/tasks)

import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { DEFAULT_SETTINGS, loadTaskSettings, openTaskStore, saveTaskProject, saveTaskSettings, TaskSettingsCommentsError, TaskSettingsConflictError, TaskSettingsInvalidError, type LoadedSettings, type TaskSettings } from "./index.ts";

const HEAD = "# Task settings, edited on the dashboard (Tasks, Settings). See the core's docs/tasks-and-mcp.md.\n";
const root = fs.mkdtempSync(path.join(tmpdir(), "dodd-settings-text-"));
let made = 0;
function workspace(text: string | null) {
  const ws = path.join(root, String(made += 1)), content = path.join(ws, "content"), file = path.join(content, "tasks", "settings.yaml");
  const put = (rel: string, body: string) => {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), body);
  };
  if (text !== null) put("content/tasks/settings.yaml", text);
  return { ws, content, put, read: () => fs.readFileSync(file, "utf8"), load: () => loadTaskSettings(content), store: () => openTaskStore({ contentDir: content, stateDir: path.join(ws, ".dodd") }) };
}
/** What a form sends: the settings that were loaded, with the change. */
const asked = ({ projects, defaultProject, statuses, priorities }: LoadedSettings, change: Partial<TaskSettings> = {}): TaskSettings =>
  ({ projects, ...(defaultProject ? { defaultProject } : {}), statuses, priorities, ...change });
/** Whether the last `saved` was refused first, because comments would be lost. */
let asks = false;
/** The file after a save of this change. The same save again must change nothing, and what is read back is what was asked for. */
function saved(text: string, change: (s: LoadedSettings) => Partial<TaskSettings>): string {
  const w = workspace(text), before = w.load();
  assert.equal(before.error, undefined);
  const wanted = asked(before, change(before));
  asks = false;
  try { saveTaskSettings(w.content, wanted, before.mtime, before.identityRevision); }
  catch (e) {
    if (!(e instanceof TaskSettingsCommentsError)) throw e;
    asks = true;
    assert.equal(w.read(), text, "nothing is written before the yes");
    saveTaskSettings(w.content, wanted, before.mtime, before.identityRevision, true);
  }
  const after = w.read();
  assert.deepEqual(asked(w.load()), JSON.parse(JSON.stringify(wanted)));
  saveTaskSettings(w.content, wanted, w.load().mtime);
  assert.equal(w.read(), after, "the same save again");
  return after;
}
const edited = <T extends { key?: string; id?: string }>(list: readonly T[], id: string, fields: Partial<T>): T[] => list.map((entry) => ((entry.key ?? entry.id) === id ? { ...entry, ...fields } : entry));
const without = <T extends { key?: string; id?: string }>(list: readonly T[], id: string): T[] => list.filter((entry) => (entry.key ?? entry.id) !== id);

let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`[settings text selftest] OK   ${name}`); };

const FILE = `${HEAD}# Ask in the team before you change this file.
x-owner: { team: one }   # not known to this version

projects:                # the ones we work on
  # Every project of the team, the busiest first.

  # Atlas is the big one.
  - key: AA              # beside Atlas
    name: "Atlas"        # its name
    dirs:
      - /made/one        # the first folder
      - /made/two        # the second one
    # after Atlas

  - { key: BB, name: Beacon }   # beside Beacon

  # Old ones

  # Cairn is above
  - name: Cairn
    key: CC
  # after Cairn

priorities:              # before the statuses, on purpose
  - { id: p1, label: Now }
  - { id: p2, label: Later }   # beside Later


statuses:
  - {id: todo, label: To do, category: open}      # new ones
  # above Doing
  - {id: doing, label: Doing, category: active}
  - {id: done, label: Done, category: closed}     # finished
# the end
`;

try {
  check("a save that changes nothing writes the same text", () => {
    assert.equal(saved(FILE, () => ({})), FILE);
  });

  check("a rename changes one value; the comments above, beside and after stay, and so does the rest", () => {
    assert.equal(saved(FILE, (s) => ({ projects: edited(s.projects, "AA", { name: "Atlas maps" }) })), FILE.replace('"Atlas"', "Atlas maps"));
    assert.equal(saved(FILE, (s) => ({ statuses: edited(s.statuses, "todo", { label: "New, or back" }) })), FILE.replace("label: To do", 'label: "New, or back"'));
    // An entry with a new id is found by its name.
    assert.equal(saved(FILE, (s) => ({ priorities: s.priorities.map((p) => (p.id === "p2" ? { ...p, id: "low" } : p)) })), FILE.replace("id: p2", "id: low"));
  });

  check("a moved entry takes its comments along, and the comments of the list stay", () => {
    assert.equal(saved(FILE, (s) => ({ statuses: [s.statuses[1], s.statuses[0], s.statuses[2]] })), FILE.replace(/( {2}- \{id: todo.*\n)( {2}# above Doing\n.*\n)/, "$2$1"));
    const moved = saved(FILE, (s) => ({ projects: [s.projects[2], s.projects[0], s.projects[1]] }));
    assert.ok(moved.includes(`projects:                # the ones we work on
  # Every project of the team, the busiest first.

  # Cairn is above
  - name: Cairn
    key: CC
  # after Cairn

  # Atlas is the big one.
  - key: AA              # beside Atlas
    name: "Atlas"        # its name
    dirs:
      - /made/one        # the first folder
      - /made/two        # the second one
    # after Atlas

  # Old ones

  - { key: BB, name: Beacon }   # beside Beacon

priorities:`), moved);
  });

  check("a removed entry takes the comments that touch it along; a block that touches none stays", () => {
    const less = saved(FILE, (s) => ({ projects: without(s.projects, "AA") }));
    assert.ok(less.includes(`projects:                # the ones we work on
  # Every project of the team, the busiest first.

  - { key: BB, name: Beacon }   # beside Beacon
`), less);
    assert.doesNotMatch(less, /Atlas|made/);
    const last = saved(FILE, (s) => ({ projects: without(s.projects, "CC") }));
    assert.ok(last.includes("  - { key: BB, name: Beacon }   # beside Beacon\n\n  # Old ones\n\npriorities:"), last);
    assert.equal(saved(FILE, (s) => ({ priorities: without(s.priorities, "p2") })), FILE.replace(/ {2}- \{ id: p2.*\n/, ""));
    // No entry is left: the list is empty, and what is about the whole list still stands there.
    const none = saved(FILE, () => ({ projects: [] }));
    assert.ok(none.includes("projects: []                # the ones we work on\n  # Every project of the team, the busiest first.\n\n  # Old ones\n\npriorities:"), none);
    // The first one after that doesn't take the list's comment for its own.
    const one = saved(none, () => ({ projects: [{ key: "DD", name: "Delta" }] }));
    assert.ok(one.includes("  # Old ones\n\n  - key: DD\n    name: Delta\n\npriorities:"), one);
    assert.match(saved(one, () => ({ projects: [] })), /# Every project[^]*# Old ones/);
  });

  check("a comment that is indented deeper goes with the entry it touches, not with the one above a blank line", () => {
    const text = `${HEAD}projects:
  - key: AA
    name: Atlas
      # directly below Atlas

      # Beacon: ask Ann first
  - key: BB
    name: Beacon

    # a block of its own

  - { key: CC, name: Cairn }
`;
    assert.equal(saved(text, (s) => ({ projects: without(s.projects, "AA") })), text.replace(/ {2}- key: AA[^]*?below Atlas\n\n/, ""));
    const less = saved(text, (s) => ({ projects: without(s.projects, "BB") }));
    assert.equal(less, text.replace(/\n {6}# Beacon[^]*?name: Beacon\n/, ""));
    assert.match(saved(text, (s) => ({ projects: [s.projects[1], s.projects[0], s.projects[2]] })), /^#.*\nprojects:\n {6}# Beacon: ask Ann first\n {2}- key: BB\n {4}name: Beacon\n\n {2}- key: AA\n {4}name: Atlas\n {6}# directly below Atlas\n\n {4}# a block of its own\n\n {2}- \{ key: CC/);
    // A field or a folder more: the comment below is there once.
    const more = saved(text, (s) => ({ projects: edited(s.projects, "AA", { dirs: ["/made/a"] }) }));
    assert.equal(more.split("# directly below Atlas").length, 2, more);
    const folders = "projects:\n  - key: AA\n    name: Atlas\n    dirs:\n      - /made/a\n      # below the folder\n\n      # about Beacon\n  - { key: BB, name: Beacon }\n";
    assert.equal(saved(folders, (s) => ({ projects: edited(s.projects, "AA", { dirs: ["/made/a", "/made/b"] }) })), HEAD + folders.replace("# below the folder\n", "# below the folder\n\n      - /made/b\n"));
    // Below a value of several lines the deeper comment would be a part of it.
    assert.match(saved(text, (s) => ({ projects: edited(s.projects, "AA", { description: "Two\nlines" }) })), /description: "Two\\nlines"\n/);
  });

  check("fields that go from the line of the dash or the bracket leave the comments above the next one", () => {
    const text = "projects:\n  - dir: /made/a   # the folder\n    # Ask Ann before a rename\n    key: AA\n    name: Atlas\n";
    assert.equal(saved(text, (s) => ({ projects: edited(s.projects, "AA", { dir: undefined }) })), `${HEAD}projects:\n  -\n    # Ask Ann before a rename\n    key: AA\n    name: Atlas\n`);
    const two = "projects:\n  - dir: /made/a\n    # the others\n    dirs:\n      - /made/b   # beside\n    # Ask Ann before a rename\n    key: AA\n    name: Atlas   # its name\n";
    assert.equal(saved(two, (s) => ({ projects: edited(s.projects, "AA", { dir: undefined, dirs: undefined }) })), `${HEAD}projects:\n  -\n    # the others\n    # Ask Ann before a rename\n    key: AA\n    name: Atlas   # its name\n`);
    const plain = "projects:\n  - dir: /made/a\n    dirs: [/made/b]\n    key: AA\n    name: Atlas\n";
    assert.equal(saved(plain, (s) => ({ projects: edited(s.projects, "AA", { dir: undefined, dirs: undefined }) })), `${HEAD}projects:\n  - key: AA\n    name: Atlas\n`);
    const flow = "projects:\n  - { dir: /made/a, dirs: [/made/b],\n      # Ask Ann before a rename\n      key: AA, name: Atlas }\n";
    assert.equal(saved(flow, (s) => ({ projects: edited(s.projects, "AA", { dir: undefined, dirs: undefined }) })), `${HEAD}projects:\n  - {\n      # Ask Ann before a rename\n      key: AA, name: Atlas }\n`);
  });

  check("a new entry comes at its place, and a comment of the one above does not become its own", () => {
    const more = saved(FILE, (s) => ({ projects: [...s.projects, { key: "DD", name: "Delta", dir: "/made/up" }], statuses: [s.statuses[0], { id: "qa", label: "QA", category: "active" }, ...s.statuses.slice(1)] }));
    assert.equal(more, FILE.replace("  # after Cairn\n", "  # after Cairn\n\n  - key: DD\n    name: Delta\n    dir: /made/up\n")
      .replace("  # above Doing", "  - id: qa\n    label: QA\n    category: active\n  # above Doing"));
    assert.equal(saved(more, (s) => ({ projects: without(s.projects, "DD") })).includes("# after Cairn"), true);
  });

  check("fields: one is added where the program writes it, one goes with the comment beside it, and folders keep theirs", () => {
    assert.equal(saved(FILE, (s) => ({ projects: edited(s.projects, "AA", { description: "Maps: all of them", dirs: ["/made/two", "/made/three"] }) })),
      FILE.replace('# its name\n', '# its name\n    description: "Maps: all of them"\n').replace("      - /made/one        # the first folder\n", "").replace("# the second one\n", "# the second one\n      - /made/three\n"));
    assert.equal(saved(FILE, (s) => ({ projects: edited(s.projects, "BB", { color: "#22d3ee" }) })), FILE.replace("name: Beacon }", 'name: Beacon, color: "#22d3ee" }'));
    assert.equal(saved(FILE, (s) => ({ projects: edited(s.projects, "AA", { dirs: undefined }) })), FILE.replace(/ {4}dirs:\n.*\n.*\n/, ""));
    assert.equal(saved(FILE, () => ({ defaultProject: "BB" })), FILE.replace("\npriorities:", "defaultProject: BB\n\npriorities:"));
    const text = "projects:\n  - key: AA\n    name: Atlas\n    description: >- # why\n      Some\n      words\n    link: missions/a # the mission\ndefaultProject: AA # for now\nstatuses:\n  - { id: todo, label: To do, category: open }\n  - { id: done, label: Done, category: closed }\n";
    assert.equal(saved(text, (s) => ({ projects: edited(s.projects, "AA", { description: "Two\nlines", link: "missions/b" }) })),
      HEAD + text.replace(">- # why\n      Some\n      words", '"Two\\nlines" # why').replace("missions/a", "missions/b"));
    assert.equal(saved(text, (s) => ({ projects: edited(s.projects, "AA", { link: undefined }), defaultProject: undefined })), HEAD + text.replace(/ {4}link.*\n/, "").replace(/default.*\n/, ""));
  });

  check("other ways to write a list: between brackets, with the dash on a line of its own, without an indent", () => {
    const text = `projects: [
  # Atlas is above
  { key: AA, name: Atlas },   # beside Atlas
  {
    key: BB,
    name: Beacon,   # its name
    color: "#22d3ee"   # its color
  }   # beside Beacon
]
statuses: [{id: todo, label: To do, category: open}, {id: done, label: Done, category: closed}]   # short
priorities:
- # first
  id: p1
  label: Now
# above Later
- id: p2
  label: Later
`;
    assert.equal(saved(text, (s) => ({ projects: edited(s.projects, "BB", { name: "Bee", color: undefined }), statuses: edited(s.statuses, "todo", { label: "New" }), priorities: [s.priorities[1], s.priorities[0]] })), `${HEAD}projects: [
  # Atlas is above
  { key: AA, name: Atlas },   # beside Atlas
  {
    key: BB,
    name: Bee,   # its name
  }   # beside Beacon
]
statuses: [{id: todo, label: New, category: open}, {id: done, label: Done, category: closed}]   # short
priorities:
# above Later
- id: p2
  label: Later
- # first
  id: p1
  label: Now
`);
    assert.ok(saved("projects: [   # ours\n  { key: AA, name: Atlas }   # beside\n]\n", () => ({ projects: [] })).endsWith("projects: [   # ours\n]\n"));
    const swapped = saved(text, (s) => ({ projects: [s.projects[1], s.projects[0], { key: "CC", name: "Cairn, or so" }] }));
    assert.match(swapped, /\{\n {4}key: BB,[^]*\},? {3}# beside Beacon\n {2}# Atlas is above\n {2}\{ key: AA, name: Atlas \}, {3}# beside Atlas\n {2}\{ key: CC, name: "Cairn, or so" \},\n\]/);
  });

  check("a file without comments looks after a save as if it were written whole", () => {
    let seed = 7;
    const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const some = <T>(list: readonly T[]) => list[upTo(list.length)];
    const LABELS = ["Plain", "With: a colon", "One, two", "# hash", "It's", "12", "yes", "- dash", "{x}", "C:\\made\\up", "Two\nlines", "long words ".repeat(12).trim()];
    let n = 0;
    const project = () => ({ key: `K${n += 1}`, name: `N${n} ${some(LABELS)}`.slice(0, 60).trim(), ...(upTo(2) ? { description: some(LABELS) } : {}), ...(upTo(2) ? { dir: "/made/up here" } : {}), ...(upTo(2) ? { dirs: ["/a", "/b", "/c"].slice(upTo(3)) } : {}), ...(upTo(3) ? {} : { color: "#22d3ee" }) });
    for (let round = 0; round < 300; round += 1) {
      const projects = Array.from({ length: upTo(4) }, project);
      const before = { projects, ...(projects.length && upTo(2) ? { defaultProject: some(projects).key } : {}), statuses: DEFAULT_SETTINGS.statuses, priorities: DEFAULT_SETTINGS.priorities.slice(upTo(3)) };
      const left = projects.filter(() => upTo(4)).map((p) => { const other = project(); return upTo(2) ? p : { ...other, key: p.key }; });
      const after = { projects: [...(upTo(2) ? left : left.reverse()), ...(upTo(2) ? [project()] : [])], statuses: edited(DEFAULT_SETTINGS.statuses, "doing", { label: some(["Doing", "In work: now"]) }), priorities: DEFAULT_SETTINGS.priorities.slice(upTo(3)) };
      const w = workspace(HEAD + stringify(before));
      saveTaskSettings(w.content, after);
      assert.equal(w.read(), HEAD + stringify(after), `round ${round}`);
    }
    const fresh = workspace(null);
    saveTaskSettings(fresh.content, DEFAULT_SETTINGS);
    assert.equal(fresh.read(), HEAD + stringify(DEFAULT_SETTINGS));
  });

  check("the program's own head stands once", () => {
    const body = "projects:\n  - { key: AA, name: Atlas } # mine\n";
    for (const text of [body, HEAD + body, HEAD + HEAD + body, `# mine first\n${HEAD}${body}`]) {
      const after = saved(text, (s) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) }));
      assert.equal(after.split(HEAD).length, 2, text);
      assert.ok(after.endsWith(body.replace("Atlas", "Maps")), text);
    }
    assert.equal(saved("# nothing set\n", () => ({ priorities: [{ id: "p1", label: "Now" }] })), `${HEAD}# nothing set\npriorities:\n  - id: p1\n    label: Now\n`);
  });

  check("Windows line ends, a byte order mark and a last line without an end stay", () => {
    const windows = (text: string) => text.replace(/\n/g, "\r\n");
    const change = (s: LoadedSettings) => ({ projects: [...edited(without(s.projects, "BB"), "AA", { name: "Maps", description: "Two\nlines" }), { key: "DD", name: "Delta" }] });
    assert.equal(saved(windows(FILE), change), windows(saved(FILE, change)));
    assert.equal(saved(`\uFEFF${windows(FILE)}`, change), `\uFEFF${windows(saved(FILE, change))}`);
    const cut = "projects:\n  - { key: AA, name: Atlas } # no line end";
    assert.equal(saved(cut, (s) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) })), HEAD + cut.replace("Atlas", "Maps"));
    // Also when the file is written whole.
    assert.doesNotMatch(saved(windows("x-all: &a { key: AA, name: Atlas }\nprojects:\n  - *a\n"), (s) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) })), /[^\r]\n/);
  });

  check("two saves in a row, there and back, keep every comment", () => {
    const comments = (text: string) => text.match(/# .*/g)!.sort();
    const there = saved(FILE, (s) => ({ projects: [...edited([...s.projects].reverse(), "BB", { name: "Bee" })], statuses: [s.statuses[2], ...s.statuses.slice(0, 2)] }));
    assert.deepEqual(comments(there), comments(FILE));
    const before = workspace(FILE).load();
    const back = saved(there, () => ({ projects: before.projects, statuses: before.statuses }));
    assert.deepEqual(comments(back), comments(FILE));
    assert.ok(back.includes("  - name: Cairn\n    key: CC\n  # after Cairn\n\npriorities:"), back);
  });

  check("anchors and aliases: changed in place while they still say the same, else the file is written whole and no value is lost", () => {
    const text = "# mine\nx-shared: &where /made/up\nprojects:\n  - &first { key: AA, name: Atlas, dir: *where } # beside\n  - { key: BB, name: Beacon }\nx-copy: *first\n";
    assert.equal(saved(text, (s) => ({ projects: edited(s.projects, "BB", { name: "Bee" }) })), HEAD + text.replace("Beacon", "Bee"));
    assert.equal(saved(text, (s) => ({ projects: [s.projects[1], s.projects[0]] })), HEAD + text.replace(/( {2}- &first.*\n)( {2}- .*\n)/, "$2$1"));
    for (const change of [(s: LoadedSettings) => ({ projects: without(s.projects, "AA") }), (s: LoadedSettings) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) })]) {
      const after = saved(text, change), raw = parse(after) as Record<string, unknown>;
      assert.deepEqual([raw["x-shared"], raw["x-copy"]], ["/made/up", { key: "AA", name: "Atlas", dir: "/made/up" }]);
      assert.ok(after.startsWith(HEAD));
      assert.ok(asks && !after.includes("# mine"));
    }
    // A mapping between braces is written whole, too; the key that isn't known stays.
    assert.deepEqual(parse(saved("{ x-own: [1, 2], projects: [{ key: AA, name: Atlas }] }\n", (s) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) })))["x-own"], [1, 2]);
  });

  check("a save asks before a person's comments are lost, and only then", () => {
    const maps = (s: LoadedSettings) => ({ projects: edited(s.projects, "AA", { name: "Maps" }) });
    const windows = (text: string) => text.replaceAll("\n", "\r\n");
    const braces = "{ projects: [{ key: AA, name: Atlas }] }\n";
    const one = (text: string) => { saved(text, maps); return asks; };
    assert.deepEqual([`${braces}# mine\n`, windows(`# mine\n${braces}`), `\uFEFF# mine\n${braces}`].map(one), [true, true, true]);
    // Dodd's own first line, a "#" in a value, and a file that is changed in place.
    assert.deepEqual([braces, HEAD + braces, windows(HEAD + braces), '{ x-own: "# no", x-more: a#b, projects: [{ key: AA, name: Atlas }] }\n', "x-all: &a { key: AA, name: Atlas }\nx-text: |\n  # text\nprojects:\n  - *a\n", FILE].map(one), Array(6).fill(false));

    // Nothing moves before the yes, a change meanwhile comes first, and a damaged file is still refused.
    const w = workspace(`# mine\n${braces}`), store = w.store(), form = w.load();
    const less = asked(form, { projects: [] });
    assert.throws(() => store.saveSettings(less, form.mtime, {}, form.identityRevision), TaskSettingsCommentsError);
    assert.throws(() => store.addProject({ key: "DD", name: "Delta" }), TaskSettingsCommentsError);
    assert.throws(() => store.saveSettings(less, form.mtime - 1000, {}, form.identityRevision, true), TaskSettingsConflictError);
    assert.equal(w.read(), `# mine\n${braces}`);
    assert.throws(() => store.addProject({ key: "DD", name: "Delta" }, true, form.mtime - 1000), TaskSettingsConflictError);
    // Tasks move without a question when the settings stay as they are.
    w.put("content/tasks/T-0001-x.md", "---\nid: T-0001\ntitle: Made up\nstatus: gone\nowner: me\n---\n");
    assert.equal(store.saveSettings(asked(form), form.mtime, { statuses: { gone: "done" } }, form.identityRevision).moved, 1);
    assert.equal(w.read(), `# mine\n${braces}`);
    assert.equal(store.addProject({ key: "DD", name: "Delta" }, true, w.load().mtime).key, "DD");
    assert.deepEqual(w.load().projects.map((p) => p.key), ["AA", "DD"]);
  });

  check("a default that was written out, and a default project that names none, stay as they are", () => {
    const text = `${HEAD}projects:\n  - { key: AA, name: Atlas }\ndefaultProject: GONE # was here\nstatuses:\n  - { id: todo, label: To do, category: open, board: true }\n  - { id: done, label: Done, category: closed }\npriorities:\n  - { id: p1, label: Now, tone: none }\n`;
    const w = workspace(text);
    const { statuses: [todo, done], projects } = w.load();
    const form = { projects: edited(projects, "AA", { name: "Maps" }), statuses: [{ id: todo.id, label: todo.label, category: todo.category }, done], priorities: [{ id: "p1", label: "Now" }] };
    saveTaskSettings(w.content, form);
    assert.equal(w.read(), text.replace("Atlas", "Maps"));
    // A new project with that key does not become the default by itself.
    saveTaskSettings(w.content, { ...form, projects: [...form.projects, { key: "GONE", name: "Back" }] });
    assert.equal(w.load().defaultProject, undefined);
  });

  check("rows that are not on the form keep their place and their comments", () => {
    const text = `${HEAD}projects:\n  - { key: AA, name: Atlas, dir: /made/up }   # this computer\n  - { key: OLDA, name: Old Atlas }   # its old name\n  - { key: BB, name: Beacon }\n`;
    const w = workspace(text);
    w.put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\naliases: [OLDA]\n");
    const form = w.load();
    saveTaskSettings(w.content, asked(form, { projects: edited(form.projects, "BB", { name: "Bee" }), defaultProject: "AA" }), form.mtime, form.identityRevision);
    assert.equal(w.read(), `${text.replace("Beacon", "Bee")}defaultProject: AA\n`);
  });

  check("Remove project and Add project keep the file, and the tasks move", () => {
    const w = workspace(FILE.replace("\npriorities:", "\ndefaultProject: BB\npriorities:"));
    const store = w.store();
    const task = store.create({ title: "One", project: "BB" });
    const form = store.settings();
    store.saveSettings(asked(form, { projects: without(form.projects, "BB"), defaultProject: undefined }), form.mtime, { projects: { BB: "AA" } }, form.identityRevision);
    assert.equal(store.get(task.id)?.project, "AA");
    assert.equal(w.read(), FILE.replace("  - { key: BB, name: Beacon }   # beside Beacon\n\n", ""));
    store.addProject({ key: "DD", name: "Delta" });
    assert.ok(w.read().includes("# Atlas is the big one.") && w.read().includes("  - key: DD\n    name: Delta\n"));
    // The other way to change one project (saveTaskProject) still works on what this one leaves.
    saveTaskProject(w.content, "DD", { name: "Dover" }, w.load().mtime);
    assert.ok(w.read().includes("    name: Dover\n") && w.read().includes("# after Cairn"));
  });

  check("a damaged file, one with a key twice, and one that was changed meanwhile are not written over", () => {
    const DAMAGED = ["projects: [\n", "projects:\n  - { key: AA, name: Atlas }\nprojects: []\n", "projects:\n  - { key: AA, name: Atlas, name: Other }\n",
      "projects:\n  - { key: AA, name: Atlas, x-note: not known in an entry }\n", "projects:\n  - *nowhere\n"];
    for (const text of DAMAGED) {
      const w = workspace(text);
      assert.throws(() => saveTaskSettings(w.content, DEFAULT_SETTINGS), TaskSettingsInvalidError, text);
      assert.equal(w.read(), text);
    }
    const w = workspace(FILE), form = w.load();
    assert.throws(() => saveTaskSettings(w.content, asked(form, { projects: [] }), form.mtime - 1000), TaskSettingsConflictError);
    assert.throws(() => saveTaskSettings(w.content, asked(form, { projects: [] }), form.mtime, "another"), TaskSettingsConflictError);
    assert.equal(w.read(), FILE);
    // Somebody writes between the last read of the save and its write: a conflict too for a caller that gave no date.
    for (const since of [form.mtime, undefined]) {
      const w = workspace(FILE);
      const read = fs.readFileSync;
      let reads = 0;
      fs.readFileSync = ((...args: Parameters<typeof read>) => {
        const text = read(...args);
        if (String(args[0]).endsWith("settings.yaml") && ++reads === 2) {
          fs.writeFileSync(args[0], `${FILE}# meanwhile\n`);
          fs.utimesSync(args[0] as string, new Date(), new Date(Date.now() + 5000));
        }
        return text;
      }) as typeof read;
      syncBuiltinESMExports();
      try { assert.throws(() => saveTaskSettings(w.content, asked(form, { projects: [] }), since), TaskSettingsConflictError); }
      finally { fs.readFileSync = read; syncBuiltinESMExports(); }
      assert.equal(w.read(), `${FILE}# meanwhile\n`);
    }
  });
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`settings text selftest: ${passed} passed`);
