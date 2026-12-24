// @selftest react-server
// What Providers (/system?tab=providers) says of the agent tools' homes: the state of each, its short name and folder, what is wrong in
// the owner's list, the counts and the newest time, and that no full path leaves the server. Made-up homes under the temp folder only.
//   node --conditions=react-server --import tsx scripts/providers-homes.selftest.ts

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import { createRequire, registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { furtherHomes, homeNames, shortFolder, usedHomes } from "../lib/data/session-homes";
import type { PageView } from "../lib/pages/page-view";
import type { ProvidersPage } from "../lib/pages/providers";
import { readHome } from "./home-files.cjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const write = (file: string, at?: Date) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
  if (at) fs.utimesSync(file, at, at);
};

function names() {
  const posix = { home: "/users/avery" };
  const short = (dir: string, from: Parameters<typeof shortFolder>[1] = posix) => shortFolder(dir, from, path.posix);
  assert.equal(short("/users/avery/.claude"), "~/.claude");
  assert.equal(short("/users/avery/a/b/c/d/claude"), "~/a/b/c/d/claude");
  assert.equal(short("/users/avery"), "~");
  assert.equal(short("/users/avery-lane/.claude"), "…/avery-lane/.claude", "a neighbour with the same beginning is outside");
  assert.equal(short("/srv/data/profiles/t3/claude"), "…/profiles/t3/claude");
  assert.equal(short("/srv/t3/claude"), "…/t3/claude", "three parts would be the full path");
  assert.equal(short("/claude"), "…/claude");
  assert.equal(short("/srv/ws/.dodd/provider-homes/codex", { home: "/users/avery", workspace: "/srv/ws" }), ".dodd/provider-homes/codex");
  assert.equal(short("/srv/data/t3/claude", { home: "/" }), "…/data/t3/claude", "a home folder that is the whole disk hides nothing");

  const windows = { home: "C:\\homes\\Avery" };
  const win = (dir: string, from: Parameters<typeof shortFolder>[1] = windows) => shortFolder(dir, from, path.win32);
  assert.equal(win("C:\\homes\\Avery\\.claude"), "~/.claude");
  assert.equal(win("c:/homes/avery/profiles/t3/claude"), "~/profiles/t3/claude", "either slash, any case");
  assert.equal(win("D:\\data\\profiles\\t3\\claude"), "…/profiles/t3/claude");
  assert.equal(win("D:\\t3\\claude"), "…/t3/claude");
  assert.equal(win("\\\\server\\share\\t3\\claude"), "…/share/t3/claude");
  assert.equal(win("D:\\ws\\.dodd\\provider-homes\\claude", { ...windows, workspace: "D:\\ws" }), ".dodd/provider-homes/claude");
  // The ways Windows can write a folder with a prefix: none of it is a part, and the drive is not shown.
  for (const [dir, folder, name] of [
    ["\\\\?\\C:\\t3\\claude", "…/t3/claude", "t3/claude"],
    ["\\\\.\\D:\\claude", "…/claude", "claude"],
    ["\\\\?\\UNC\\srv\\share\\claude", "…/share/claude", "share/claude"],
    ["\\\\?\\C:\\homes\\Avery\\t3\\claude", "~/t3/claude", "t3/claude"],
  ] as const) {
    assert.equal(win(dir), folder);
    assert.deepEqual(homeNames([dir], windows, path.win32), [name]);
  }
  assert.equal(win("D:\\ws\\.dodd\\provider-homes\\claude", { ...windows, workspace: "\\\\?\\D:\\ws" }), ".dodd/provider-homes/claude");

  const named = (dirs: string[]) => homeNames(dirs, posix, path.posix);
  assert.deepEqual(named(["/users/avery/profiles/t3/claude", "/srv/x/nova/claude"]), ["t3/claude", "nova/claude"]);
  assert.deepEqual(named(["/users/avery/claude"]), ["~/claude"], "the name of the user's folder is not shown");
  assert.deepEqual(named(["/srv/a/t3/claude", "/srv/b/t3/claude", "/srv/b/nova/claude"]), ["a/t3/claude", "b/t3/claude", "nova/claude"], "only those that share a name get longer");
  assert.deepEqual(named(["/srv/a/x/t3/claude", "/srv/b/x/t3/claude"]), ["a/x/t3/claude", "b/x/t3/claude"], "until they differ");
  assert.deepEqual(named(["/a/t3/claude", "/b/t3/claude"]), ["t3/claude", "t3/claude (2)"], "one part more would be the full path");
  assert.deepEqual(homeNames(["D:\\t3\\claude", "E:\\t3\\claude", "C:\\homes\\Avery\\t3\\claude"], windows, path.win32), ["t3/claude", "t3/claude (2)", "~/t3/claude"]);
}

async function states(root: string) {
  const at = (...parts: string[]) => path.join(root, "states", ...parts);
  const nothing = { sessions: null, last: null, first: null, unread: 0, links: 0, untimed: 0, made: [], undated: 0 };
  // When the files were made is the computer's own record; its days are tested below, with times of our own.
  const readable = (...[agent, home]: Parameters<typeof readHome>) => {
    const { made, undated, ...rest } = readHome(agent, home);
    assert.equal(made.reduce((sum, day) => sum + day.count, undated), (rest.sessions ?? 0) - rest.untimed, "each session with a time was made on one day");
    return rest;
  };
  const old = new Date("2026-12-01T10:00:00Z");
  const newest = new Date("2026-12-06T09:30:00Z");

  write(at("claude", "projects", "ATLAS", "one.jsonl"), newest);
  write(at("claude", "projects", "NOVA", "two.jsonl"), old);
  write(at("claude", "projects", "NOVA", "notes.txt"), new Date("2026-12-09T00:00:00Z"));
  write(at("claude", "projects", "NOVA", "two", "subagents", "deep.jsonl"), new Date("2026-12-09T00:00:00Z"));
  assert.deepEqual(readable("claude", at("claude")), { state: "readable", used: true, sessions: 2, last: newest.getTime(), first: old.getTime(), unread: 0, links: 0, untimed: 0 }, "the newest change of a session, also in a folder that is older");
  write(at("codex", "sessions", "2026", "12", "01", "rollout-a.jsonl"), newest);
  write(at("codex", "sessions", "2026", "12", "06", "rollout-b.jsonl"), old);
  write(at("codex", "sessions", "2026", "12", "06", "other.jsonl"), new Date("2026-12-09T00:00:00Z"));
  assert.deepEqual(readable("codex", at("codex")), { state: "readable", used: true, sessions: 2, last: newest.getTime(), first: old.getTime(), unread: 0, links: 0, untimed: 0 }, "an old session that was taken up again is the newest");
  write(at("agy", "antigravity", "brain", "one", ".system_generated", "logs", "transcript.jsonl"), old);
  fs.mkdirSync(at("agy", "antigravity", "brain", "no-transcript"), { recursive: true });
  assert.deepEqual(readable("antigravity", at("agy")), { state: "readable", used: true, sessions: 1, last: old.getTime(), first: old.getTime(), unread: 0, links: 0, untimed: 0 });

  fs.mkdirSync(at("empty", "projects"), { recursive: true });
  assert.deepEqual(readable("claude", at("empty")), { state: "readable", used: true, sessions: 0, last: null, first: null, unread: 0, links: 0, untimed: 0 }, "0 only where the folder was read");
  assert.deepEqual(readHome("claude", at("gone")), { state: "missing", used: false, ...nothing });
  assert.deepEqual(readHome("codex", at("empty")), { state: "noSessionFolder", used: false, ...nothing }, "Claude Code's home is no home of Codex");
  write(at("file", "projects"));
  assert.deepEqual(readHome("claude", at("file")), { state: "unreadable", used: true, ...nothing });
  assert.deepEqual(readHome("claude", at("file", "projects")), { state: "unreadable", used: false, ...nothing }, "a home that is a file, as on Sessions");

  // Rights: Windows has no chmod, and root may read everything.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    // A folder that can be listed while its files don't say when they changed.
    const silent = at("claude", "projects", "ATLAS");
    fs.chmodSync(silent, 0o444);
    try {
      assert.deepEqual(readable("claude", at("claude")), { state: "readable", used: true, sessions: 2, last: old.getTime(), first: old.getTime(), unread: 0, links: 0, untimed: 1 }, "the newest is not known, and that is said");
    } finally {
      fs.chmodSync(silent, 0o755);
    }
    const locked = at("claude", "projects", "NOVA");
    fs.chmodSync(locked, 0);
    try {
      assert.deepEqual(readable("claude", at("claude")), { state: "readable", used: true, sessions: 1, last: newest.getTime(), first: newest.getTime(), unread: 1, links: 0, untimed: 0 });
      fs.renameSync(at("claude", "projects", "ATLAS"), at("ATLAS"));
      assert.deepEqual(readHome("claude", at("claude")), { state: "unreadable", used: true, ...nothing }, "nothing could be read: not 0");
    } finally {
      fs.chmodSync(locked, 0o755);
    }
    fs.chmodSync(at("empty", "projects"), 0);
    try {
      assert.deepEqual(readHome("claude", at("empty")), { state: "unreadable", used: true, ...nothing });
    } finally {
      fs.chmodSync(at("empty", "projects"), 0o755);
    }
  }

  // Each folder is listed once, each session asked once for its time, and nothing is opened.
  const listed = mock.method(fs, "readdirSync");
  const asked = mock.method(fs, "statSync");
  const opened = [mock.method(fs, "openSync"), mock.method(fs, "readFileSync")];
  try {
    for (let i = 0; i < 600; i++) write(at("many", "projects", `P-${i % 3}`, `${i}.jsonl`), old);
    [listed, asked, ...opened].forEach((m) => m.mock.resetCalls());
    const many = readHome("claude", at("many"));
    assert.deepEqual([many.sessions, many.first], [600, old.getTime()]);
    assert.deepEqual([listed.mock.callCount(), asked.mock.callCount(), ...opened.map((m) => m.mock.callCount())], [4, 601, 0, 0]);
  } finally {
    mock.restoreAll();
  }
}

/** "Recently read": the days on which sessions were made, from times of our own (no system lets a test set them). */
function days(root: string) {
  const home = path.join(root, "days", "claude");
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime();
  const made: Record<string, number> = { "a.jsonl": at(20, 9), "b.jsonl": at(20, 17), "c.jsonl": at(23, 8), "none.jsonl": 0 };
  for (let i = 1; i <= 8; i++) made[`old-${i}.jsonl`] = at(i, 12);
  for (const name of Object.keys(made)) write(path.join(home, "projects", "ATLAS", name), new Date(at(24, 1)));
  const real = fs.statSync;
  mock.method(fs, "statSync", (file: string, ...rest: []) => (path.basename(file) in made ? { mtimeMs: at(24, 1), birthtimeMs: made[path.basename(file)] } : real(file, ...rest)));
  try {
    const read = readHome("claude", home);
    assert.deepEqual([read.sessions, read.undated], [12, 1], "a file that doesn't say when it was made is on no day");
    assert.equal(read.first, at(1, 12), "the oldest session: the earliest a file was made, although all were changed later");
    assert.deepEqual(read.made, [{ at: at(23, 8), count: 1 }, { at: at(20, 17), count: 2 }, ...[8, 7, 6, 5, 4, 3].map((day) => ({ at: at(day, 12), count: 1 }))], "newest day first, the time of its last session, eight days");
  } finally {
    mock.restoreAll();
  }
}

function lists(root: string) {
  const at = (n: number) => path.join(root, "list", String(n));
  const primary = at(0);
  for (let i = 0; i <= 12; i++) fs.mkdirSync(path.join(at(i), "projects"), { recursive: true });
  assert.deepEqual(furtherHomes(undefined, primary), { listed: [], skipped: {} });
  assert.deepEqual(furtherHomes("not/a/list", primary).skipped, { noList: 1 });
  assert.deepEqual(furtherHomes([at(2), "relative/dir", at(99), 7, primary, at(1), `${at(2)}${path.sep}`, at(99)], primary), {
    listed: [at(2), at(99), at(1)], skipped: { notAbsolute: 2, repeated: 3 },
  }, "in the order of the file, also one that is missing");
  const twelve = Array.from({ length: 12 }, (_, i) => at(i + 1));
  assert.deepEqual(usedHomes("claude", [at(99), ...twelve]), twelve.slice(0, 10), "a missing one takes no place of the ten");
}

async function page(root: string) {
  const user = path.join(root, "users", "avery-lane");
  const ws = path.join(root, "ws");
  const machine = path.join(ws, ".dodd", "machine.yaml");
  Object.assign(process.env, { DODD_HOME: ws, HOME: user, USERPROFILE: user, CLAUDE_CONFIG_DIR: path.join(user, ".claude"), CODEX_HOME: path.join(user, ".codex"), AGY_HOME: path.join(user, ".gemini"), ANTIGRAVITY_HOME: path.join(user, ".gemini") });
  delete process.env.DODD_SESSION_SOURCE;
  fs.mkdirSync(path.dirname(machine), { recursive: true });
  const when = new Date("2026-12-06T09:30:00Z");
  write(path.join(user, ".claude", "projects", "ATLAS", "one.jsonl"), when);
  write(path.join(user, "a", "t3", "claude", "projects", "ATLAS", "two.jsonl"), when);
  fs.mkdirSync(path.join(root, "shared", "nova", "codex", "notes"), { recursive: true });
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadProvidersPage, expectedHomes } = await import("../lib/pages/providers");
  const { sessionAgentTabs } = await import("../lib/data/sessions");
  const checked = (view: PageView<ProvidersPage>) => {
    const said = JSON.stringify(view);
    assert.ok(!said.includes(JSON.stringify(root).slice(1, -1)) && !said.includes(path.basename(root)) && !said.includes("avery-lane"), `no full path: ${said}`);
    return view;
  };
  /** The last view: on a slow computer a home can miss the first one. */
  const settled = async (first: PageView<ProvidersPage>) => {
    let view = checked(first);
    while (view.later) view = checked(await view.later);
    return view;
  };
  const load = async () => settled(await loadProvidersPage());
  const lines = (view: Awaited<ReturnType<typeof load>>) => view.rows.map((r) => [r.agent, r.name, r.folder, r.state, r.sessions, r.last]);

  // Without the file: the default homes. One that is not there is no fault.
  const defaults = [["claude", "Default", "~/.claude", "readable", 1, when.getTime()], ["codex", "Default", "~/.codex", "unused", null, null], ["antigravity", "Default", "~/.gemini", "unused", null, null]];
  assert.deepEqual(lines(await load()), defaults);

  fs.writeFileSync(machine, `version: 1\nagentHomes:\n  claude:\n    extraHomes: ${JSON.stringify([path.join(user, "b", "t3", "claude"), "relative/t3", path.join(user, "a", "t3", "claude"), path.join(user, ".claude")])}\n  codex:\n    extraHomes: ${JSON.stringify([path.join(root, "shared", "nova", "codex")])}\n`);
  const view = await load();
  assert.deepEqual(lines(view), [
    defaults[0],
    ["claude", "b/t3/claude", "~/b/t3/claude", "missing", null, null],
    ["claude", "a/t3/claude", "~/a/t3/claude", "readable", 1, when.getTime()],
    defaults[1],
    ["codex", "nova/codex", "…/shared/nova/codex", "noSessionFolder", null, null],
    defaults[2],
  ]);
  assert.deepEqual([view.skipped, view.settingsUnread, view.partial, new Set(view.rows.map((r) => r.id)).size], [{ notAbsolute: 1, repeated: 1 }, false, [], 6]);
  assert.deepEqual(view.recent.map((r) => [r.name, r.agent, r.kind, r.count]).sort(), [["Default", "claude", "new", 1], ["a/t3/claude", "claude", "new", 1]], "only the homes that were read say what is new");
  assert.deepEqual(expectedHomes(), { claude: 3, codex: 2, antigravity: 1 });
  assert.deepEqual(sessionAgentTabs().map((t) => [t.id, t.count]), [["claude", 2]], "Sessions still reads only the homes that hold sessions");
  assert.deepEqual(fs.readdirSync(path.dirname(machine)), ["machine.yaml"], "reading writes nothing");

  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = path.join(user, ".claude", "projects", "NOVA");
    fs.mkdirSync(locked, { mode: 0 });
    const part = await load();
    fs.rmdirSync(locked);
    assert.deepEqual(part.partial.map((p) => p.name), ["Claude Code, Default"]);
    assert.match(part.partial[0]!.reason, /^1 folder in this home can't be read, so there may be more sessions, later and older ones\./);

    const silent = path.join(user, ".claude", "projects", "ATLAS");
    fs.chmodSync(silent, 0o444);
    const untimed = await load();
    fs.chmodSync(silent, 0o755);
    assert.deepEqual([untimed.rows[0]!.sessions, untimed.rows[0]!.last, untimed.partial], [1, null, [{
      name: "Claude Code, Default", reason: "The time of 1 session can't be read, so the last session may be later than shown, and an older one may be missing. Allow Dodd to read this home, then retry.",
    }]]);
  }

  // A default home at another place was put there on purpose: a missing one is a missing folder.
  for (const [variable, agent] of [["CLAUDE_CONFIG_DIR", "claude"], ["CODEX_HOME", "codex"], ["AGY_HOME", "antigravity"]] as const) {
    const before = process.env[variable];
    process.env[variable] = path.join(user, "set", agent);
    const { name, folder, state } = (await load()).rows.find((r) => r.agent === agent)!;
    assert.deepEqual([name, folder, state], ["Default", `~/set/${agent}`, "missing"]);
    process.env[variable] = before;
  }

  // Past ten homes that are there, the rest is not in the list.
  const many = Array.from({ length: 12 }, (_, i) => path.join(user, "many", String(i), "claude"));
  many.forEach((dir) => fs.mkdirSync(path.join(dir, "projects"), { recursive: true }));
  const list = (homes: string[]) => fs.writeFileSync(machine, `version: 1\nagentHomes:\n  claude:\n    extraHomes: ${JSON.stringify(homes)}\n`);
  list([path.join(user, "gone", "claude"), ...many]);
  const full = await load();
  assert.deepEqual([full.rows.filter((r) => r.agent === "claude").length, full.skipped], [12, { overLimit: 2 }]);

  // The places go to the homes that Sessions reads: not to one that is a file, a link to itself or a locked folder.
  const file = path.join(user, "odd", "file");
  const odd = [file];
  write(file);
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const [loop, locked] = [path.join(user, "odd", "loop"), path.join(user, "odd", "locked")];
    fs.symlinkSync(loop, loop);
    fs.mkdirSync(path.join(locked, "projects"), { recursive: true });
    fs.chmodSync(locked, 0);
    odd.push(loop, locked);
  }
  const good = many.slice(0, 10);
  good.forEach((dir) => write(path.join(dir, "projects", "ATLAS", `${path.basename(path.dirname(dir))}.jsonl`), when));
  list([...odd, ...good]);
  let same: Awaited<ReturnType<typeof load>>;
  try {
    same = await load();
    assert.deepEqual(usedHomes("claude", [...odd, ...good]), good);
  } finally {
    if (odd.length > 1) fs.chmodSync(odd[2]!, 0o755);
  }
  assert.deepEqual([same.rows.filter((r) => r.agent === "claude").map((r) => r.state), same.skipped], [["readable", ...odd.map(() => "unreadable"), ...good.map(() => "readable")], {}], "all ten that Sessions reads");
  assert.deepEqual(same.recent.slice(0, odd.length).map((r) => [r.kind, r.count, r.at]), odd.map(() => ["unreadable", 0, 0]), "a home that can't be read says so, before what is new");

  // At most four processes at once, and none for a home that is past the limit for certain.
  const forty = Array.from({ length: 40 }, (_, i) => path.join(user, "forty", String(i), "claude"));
  forty.forEach((dir) => fs.mkdirSync(path.join(dir, "projects"), { recursive: true }));
  list(forty);
  const log = path.join(root, "processes.log");
  const watch = path.join(root, "watch.cjs");
  fs.writeFileSync(watch, `const fs = require("node:fs");
if (String(process.argv[1]).endsWith("read-home.cjs")) {
  fs.appendFileSync(${JSON.stringify(log)}, "+ " + process.argv[3] + "\\n");
  process.on("exit", () => fs.appendFileSync(${JSON.stringify(log)}, "- " + process.argv[3] + "\\n"));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
}
`);
  process.env.NODE_OPTIONS = `--require ${JSON.stringify(watch)}`;
  try {
    const [some] = await Promise.all([load(), load()]);
    assert.deepEqual([some.rows.length, some.skipped], [13, { overLimit: 30 }]);
  } finally {
    delete process.env.NODE_OPTIONS;
  }
  const events = fs.readFileSync(log, "utf8").trim().split("\n");
  let [now, most] = [0, 0];
  for (const event of events) most = Math.max(most, (now += event.startsWith("+") ? 1 : -1));
  assert.equal(most, 4, "processes at once, over two requests");
  const started = events.filter((e) => e.startsWith("+")).map((e) => e.slice(2));
  assert.deepEqual([...new Set(started)].sort(), [path.join(user, ".claude"), path.join(user, ".codex"), path.join(user, ".gemini"), ...forty.slice(0, 10)].sort(), "the homes past the limit are not read");

  // A process that can't be started, at once or a moment later: the home can't be read now, and is asked again at the next load.
  for (const code of ["ENOMEM", "EMFILE"]) {
    const spawned = mock.method(childProcess, "spawn", () => {
      const fault = Object.assign(new Error(`spawn ${code}`), { code });
      if (code === "ENOMEM") throw fault;
      const child = new childProcess.ChildProcess(); // without stdout, as Node leaves it then
      setImmediate(() => child.emit("error", fault));
      return child;
    });
    syncBuiltinESMExports();
    list([]);
    try {
      assert.deepEqual((await load()).rows.map((r) => r.state), ["unreadable", "unreadable", "unreadable"], code);
      assert.equal(spawned.mock.callCount(), 3);
    } finally {
      mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.deepEqual(lines(await load()), defaults, `${code}: asked again`);
  }

  // A home that hangs costs its own row only. This process never asks it anything: it would hang, too.
  const dead = path.join(user, "dead", "claude");
  fs.mkdirSync(path.join(dead, "projects"), { recursive: true });
  list([dead, path.join(user, "a", "t3", "claude")]);
  const touched: unknown[] = [];
  for (const name of ["existsSync", "statSync", "lstatSync", "readdirSync", "realpathSync", "accessSync", "openSync"] as const) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    mock.method(fs, name, (...args: unknown[]) => {
      if (String(args[0]).startsWith(dead)) touched.push([name, args[0]]);
      return real(...args);
    });
  }
  Object.assign(process.env, { DODD_TEST_HANGING_HOME: dead, NODE_OPTIONS: `--require ${JSON.stringify(path.join(HERE, "..", "e2e", "fixtures", "hanging-home.cjs"))}` });
  try {
    assert.deepEqual(expectedHomes(), { claude: 3, codex: 1, antigravity: 1 });
    const from = performance.now();
    const [first, second] = await Promise.all([loadProvidersPage(), loadProvidersPage()]);
    // On a slow computer another home can miss the first view, too.
    let early = checked(first);
    while (early.later && early.rows.filter((r) => r.state === "reading").length > 1) early = checked(await early.later);
    const others = [["claude", "t3/claude", "~/a/t3/claude", "readable", 1, when.getTime()], defaults[1], defaults[2]];
    const name = "dead/claude";
    assert.deepEqual(lines(early), [defaults[0], ["claude", name, `~/${name}`, "reading", null, null], ...others], "the others don't wait for it");
    for (const last of await Promise.all([settled(first), settled(second)])) {
      assert.deepEqual(lines(last), [defaults[0], ["claude", name, `~/${name}`, "unreadable", null, null], ...others]);
      assert.deepEqual([last.partial, last.error], [[], undefined]);
    }
    const all = performance.now() - from;
    assert.ok(all >= 4_900 && all < 12_000, `the hanging one was given up after ${Math.round(all)} ms`);
    assert.deepEqual(touched, [], "the dashboard's own process leaves it alone");
    assert.equal(fs.readFileSync(`${dead}.log`, "utf8").trim().split("\n").length, 1, "asked for twice, read by one process");
    const { changeAgentHome } = await import("../lib/data/sessions");
    await assert.rejects(changeAgentHome({ agent: "claude", action: "add", name: "Dead", folder: dead, revision: (await load()).revision }), /got no answer from that folder/);
  } finally {
    mock.restoreAll();
    delete process.env.DODD_TEST_HANGING_HOME;
    delete process.env.NODE_OPTIONS;
  }

  fs.writeFileSync(machine, "agentHomes: [\n");
  const broken = await load();
  assert.deepEqual([lines(broken), broken.settingsUnread, broken.skipped], [defaults, true, {}], "a file that can't be read leaves the default homes");

  // Everything fails: said without the system's words, which name the folder.
  mock.method(os, "homedir", () => { throw Object.assign(new Error(`EACCES: ${user}`), { code: "EACCES" }); });
  try {
    const failed = await load();
    assert.deepEqual([failed.rows, failed.error?.name], [[], "Homes"]);
    assert.match(failed.error!.reason, /can't be read\. Retry/);
  } finally {
    mock.restoreAll();
  }

  // A workspace of its own reads its own homes only, also when the private file is broken.
  process.env.DODD_SESSION_SOURCE = "workspace";
  const own = await load();
  assert.deepEqual([own.settingsUnread, own.rows.map((r) => [r.name, r.folder])], [false, ["claude", "codex", "antigravity"].map((a) => ["Default", `.dodd/provider-homes/${a}`])]);
}

/** Adding, naming and removing a home: through the route, over the same made-up computer. */
async function changes(root: string) {
  const user = path.join(root, "users", "avery-lane");
  const machine = path.join(root, "ws", ".dodd", "machine.yaml");
  delete process.env.DODD_SESSION_SOURCE;
  const { POST } = await import("../app/api/providers/homes/route");
  const { loadProvidersPage } = await import("../lib/pages/providers");
  const load = async () => {
    let view = await loadProvidersPage();
    while (view.later) view = await view.later;
    return view;
  };
  const claude = async () => (await load()).rows.filter((r) => r.agent === "claude").map((r) => [r.name, r.state, r.sessions]);
  const host = "127.0.0.1:38611";
  const send = async (body: unknown, headers: Record<string, string> = { origin: `http://${host}`, "sec-fetch-site": "same-origin" }) => {
    const res = await POST(new Request(`http://${host}/api/providers/homes`, { method: "POST", headers: { host, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
    const said = (await res.json()) as { id?: string; error?: string; revision?: string | null };
    assert.ok(!said.error || (!said.error.includes(path.basename(root)) && !said.error.includes("avery-lane")), `no full path: ${said.error}`);
    return { status: res.status, ...said };
  };
  const revision = async () => (await load()).revision;
  const file = () => fs.readFileSync(machine, "utf8");
  const second = path.join(user, "second", "claude");
  write(path.join(second, "projects", "ATLAS", "three.jsonl"), new Date("2026-12-07T09:30:00Z"));
  const filesOf = () => fs.readdirSync(second, { recursive: true }).map(String).sort();
  const before = filesOf();

  // Only the dashboard page itself may send it, and nothing is written for anybody else.
  fs.rmSync(machine, { force: true });
  const add = { action: "add", tool: "claude", name: "Second", folder: second, revision: null };
  for (const headers of [{}, { origin: "http://evil.test", "sec-fetch-site": "same-origin" }, { origin: `http://${host}` }, { origin: `http://${host}`, "sec-fetch-site": "cross-site" }] as Record<string, string>[]) {
    assert.equal((await send(add, headers)).status, 403);
  }
  for (const body of ["not json", "[]", { ...add, tool: "antigravity" }, { ...add, action: "move" }, { ...add, folder: 7 }, { ...add, revision: undefined }]) {
    assert.equal((await send(body)).status, 400, JSON.stringify(body));
  }
  assert.ok(!fs.existsSync(machine), "a refused request writes nothing");

  // No file yet: the first home makes it. "~" is the home folder.
  const added = await send({ ...add, folder: "~/second/claude" });
  assert.equal(added.status, 200, added.error);
  assert.deepEqual((await claude()).at(-1), ["Second", "readable", 1]);
  assert.deepEqual((await load()).rows.find((r) => r.id === added.id)?.editable, true);

  // Comments and everything else in the file stay.
  fs.writeFileSync(machine, `# kept by the owner\nversion: 1\nagentHomes:\n  claude:\n    extraHomes:\n      # the second computer's copy\n      - ${JSON.stringify(second)}\n      - relative/dir\nsomethingElse:\n  stays: true # this too\n`);
  const more = path.join(user, "more", "claude");
  fs.mkdirSync(more, { recursive: true });
  let res = await send({ ...add, name: "No sessions yet", folder: more, revision: await revision() });
  assert.equal(res.status, 200, res.error);
  assert.deepEqual((await claude()).at(-1), ["No sessions yet", "noSessionFolder", null]);
  for (const kept of ["# kept by the owner", "# the second computer's copy", "stays: true # this too", "- relative/dir"]) assert.ok(file().includes(kept), `${kept} in ${file()}`);

  // What is refused, and the file stays as it was.
  const whole = file();
  const now = await revision();
  const notFolder = path.join(user, "a-file");
  write(notFolder);
  const refused: [Record<string, unknown>, number, RegExp][] = [
    [{ folder: path.join(user, "nothing-here") }, 422, /no folder there/],
    [{ folder: notFolder }, 422, /is a file/],
    [{ folder: "relative/dir" }, 422, /whole path/],
    [{ folder: "\\\\server\\share\\claude" }, 422, /network share/],
    [{ folder: "//server/share/claude" }, 422, /network share/],
    [{ folder: second + path.sep }, 422, /already the home “second\/claude”/],
    [{ folder: path.join(user, ".claude") }, 422, /already the home “Default”/],
    [{ name: "  " }, 422, /Give the home a name/],
    [{ name: "\u200b" }, 422, /Give the home a name/],
    [{ name: "\u2060\u00ad\u3164\u2800" }, 422, /Give the home a name/],
    [{ name: "x".repeat(41) }, 422, /at most 40/],
    [{ name: "two\nlines" }, 422, /one line/],
    [{ name: "DEFAULT", folder: path.join(user, "a", "t3", "claude") }, 422, /is called/],
    [{ revision: "0".repeat(64) }, 409, /changed elsewhere/],
  ];
  for (const [change, status, words] of refused) {
    res = await send({ ...add, name: "Third", folder: path.join(user, "a", "t3", "claude"), revision: now, ...change });
    assert.equal(res.status, status, JSON.stringify(change));
    assert.match(res.error!, words);
  }
  if (process.platform !== "win32") {
    const link = path.join(user, "link-to-second");
    fs.symlinkSync(second, link);
    assert.match((await send({ ...add, name: "Third", folder: link, revision: now })).error!, /already the home/, "also through a link");
  }
  assert.equal(file(), whole);

  // A name, and another one for it.
  const id = added.id!;
  res = await send({ action: "rename", tool: "claude", id, name: " Proxy profile ", revision: now });
  assert.equal(res.status, 200, res.error);
  assert.deepEqual((await claude())[1], ["Proxy profile", "readable", 1]);
  res = await send({ action: "rename", tool: "claude", id, name: "Proxy", revision: res.revision });
  assert.equal(res.status, 200, res.error);
  assert.deepEqual((await claude())[1], ["Proxy", "readable", 1]);
  assert.equal((await send({ action: "rename", tool: "claude", id, name: "Other", revision: now })).status, 409, "an old page writes nothing");
  assert.match((await send({ action: "rename", tool: "claude", id: "claude-default", name: "Mine", revision: res.revision })).error!, /default home/);
  assert.match((await send({ action: "remove", tool: "claude", id: "claude-default", revision: res.revision })).error!, /default home/);
  assert.equal((await send({ action: "remove", tool: "codex", id, revision: res.revision })).status, 404);

  // The folder is gone: the home stays in the list and says so, also to Sessions, and can be removed.
  fs.renameSync(second, `${second}.away`);
  assert.deepEqual((await claude())[1], ["Proxy", "missing", null]);
  const { sessionTreeHomes } = await import("../lib/data/sessions");
  assert.ok(sessionTreeHomes().some((h) => h.tool === "claude" && h.away), "Sessions is told of it");
  fs.renameSync(`${second}.away`, second);

  // Two pages at once: one of them is told.
  const at = await revision();
  const both = await Promise.all(["One", "Two"].map((name) => send({ action: "rename", tool: "claude", id, name, revision: at })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);

  // Removing takes the entry and its name, never a file.
  res = await send({ action: "remove", tool: "claude", id, revision: await revision() });
  assert.equal(res.status, 200, res.error);
  assert.deepEqual((await claude()).map((r) => r[0]), ["Default", "No sessions yet"]);
  assert.deepEqual(filesOf(), before, "the home's files are as they were");
  assert.ok(file().includes("stays: true # this too") && !file().includes("Proxy") && !file().includes(second), file());
  assert.ok(file().includes("# the second computer's copy"), "a comment in the list stays, also when the entry under it goes");

  // Removing one home of several keeps every other entry and comment, in the list and among the names.
  const [a, b, c] = ["a", "b", "c"].map((n) => path.join(user, "list", n, "claude"));
  for (const dir of [a!, b!, c!]) fs.mkdirSync(dir, { recursive: true });
  const [A, B, C] = [a!, b!, c!].map((dir) => JSON.stringify(dir));
  const listed = (lines: string[]) => `version: 1\nagentHomes:\n  claude:\n    extraHomes:\n${lines.map((l) => `      ${l}\n`).join("")}`;
  const idOf = async (name: string) => (await load()).rows.find((r) => r.name === name)!.id;
  const names = `    names:\n      # the names\n      ${A}: Aaa\n      ${B}: Bbb # b\n      ${C}: Ccc\n`;
  fs.writeFileSync(machine, listed(["# about A", `- ${A} # A inline`, "# about B", `- ${B} # B inline`, "# about C", `- ${C}`]) + names);
  for (const [name, left] of [
    ["Aaa", ["# about A", "# about B", `- ${B} # B inline`, "# about C", `- ${C}`]],
    ["Ccc", ["# about A", "# about B", `- ${B} # B inline`, "# about C"]],
  ] as const) {
    res = await send({ action: "remove", tool: "claude", id: await idOf(name), revision: await revision() });
    assert.equal(res.status, 200, res.error);
    assert.ok(file().startsWith(listed([...left])), file());
    assert.ok(file().includes("# the names") && file().includes(`${B}: Bbb # b`) && !file().includes(`: ${name}`), file());
  }

  // What the write and the route promise. Each of these starts from a file of its own.
  const { readMachineRegistry, writeMachineRegistry } = await import("../../../packages/core-lib/src/project-identity");
  const { takeLock, releaseLock } = await import("../../../packages/core-lib/src/locks.mjs");
  const ws = path.join(root, "ws");
  // The dashboard has no YAML of its own; this is the one the registry is read with.
  const { parse, stringify } = createRequire(path.join(HERE, "../../../packages/core-lib/package.json"))("yaml") as { parse: (text: string) => unknown; stringify: (value: unknown) => string };
  const own = (claudeTool: Record<string, unknown>) => fs.writeFileSync(machine, `# mine\n${stringify({ version: 1, agentHomes: { claude: claudeTool } })}`);
  const tool = () => (parse(file()) as { agentHomes: { claude: Record<string, unknown> } }).agentHomes.claude;
  const spare = path.join(user, "spare", "claude");
  fs.mkdirSync(path.join(spare, "projects"), { recursive: true });
  const addSpare = async (more: Record<string, unknown> = {}) => send({ ...add, name: "Spare", folder: spare, revision: await revision(), ...more });
  const spareId = async () => (await load()).rows.find((r) => r.name === "Spare")!.id;

  // The file is made for its owner alone, also where it is patched.
  own({ extraHomes: [more] });
  const opened = mock.method(fs, "openSync");
  syncBuiltinESMExports();
  try {
    assert.equal((await addSpare()).status, 200);
    assert.ok(file().startsWith("# mine"), "patched, not written anew");
    assert.deepEqual(opened.mock.calls.filter((c) => String(c.arguments[0]).startsWith(`${machine}.`)).map((c) => c.arguments[2]), [0o600]);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }

  // What Dodd doesn't know of a tool's entry is carried over.
  own({ extraHomes: [more], later: { kept: true } });
  assert.equal((await addSpare()).status, 200);
  assert.deepEqual(tool().later, { kept: true });

  // Ten further homes and no more.
  own({ extraHomes: Array.from({ length: 10 }, (_, i) => path.join(user, "ten", String(i))) });
  res = await addSpare();
  assert.equal(res.status, 422);
  assert.match(res.error!, /10 further homes/);

  // A new name passes the same checks as a first one.
  own({ extraHomes: [spare, more], names: { [spare]: "Spare", [more]: "More" } });
  for (const [name, words] of [["more", /is called/], [" ", /Give the home a name/], ["x".repeat(41), /at most 40/]] as const) {
    res = await send({ action: "rename", tool: "claude", id: await spareId(), name, revision: await revision() });
    assert.equal(res.status, 422, name);
    assert.match(res.error!, words);
  }

  // One folder written twice goes at once, else it would be back.
  own({ extraHomes: [spare, spare + path.sep, more], names: { [spare]: "Spare" } });
  assert.equal((await send({ action: "remove", tool: "claude", id: await spareId(), revision: await revision() })).status, 200);
  assert.deepEqual(tool().extraHomes, [more]);

  // A name that was left for the folder goes when the folder comes again.
  own({ extraHomes: [more], names: { [spare + path.sep]: "Old" } });
  assert.equal((await addSpare()).status, 200);
  assert.deepEqual(Object.values(tool().names as object), ["Spare"]);

  // A byte order mark stays, and a patch that would not say what was meant is not used.
  fs.writeFileSync(machine, `\uFEFF# mine\nversion: 1\n`);
  assert.equal((await addSpare()).status, 200);
  assert.ok(file().startsWith("\uFEFF# mine"), JSON.stringify(file().slice(0, 20)));
  const meant = { version: 1, agentHomes: { claude: { extraHomes: [more] } } };
  const asItWas = file();
  assert.throws(() => writeMachineRegistry(ws, meant, readMachineRegistry(ws).revision, [{ agentHomes: { claude: { extraHomes: [spare] } } }]), /Edit the file by hand.*machine\.yaml/);
  assert.equal(file(), asItWas);

  // Four forms of the file in which a comment of something else was lost. Each result is compared byte for byte.
  const kept = path.join(user, "kept", "claude");
  fs.mkdirSync(kept, { recursive: true });
  const [K, S] = [JSON.stringify(kept), JSON.stringify(spare)];
  const line = (value: unknown) => stringify(value).trimEnd();
  const refusedAs = async (start: string, change: () => Promise<{ status: number; error?: string }>) => {
    fs.writeFileSync(machine, start);
    res = { ...res, ...(await change()) };
    assert.equal(res.status, 422, res.error);
    assert.match(res.error!, /^Edit the file by hand: .*\.dodd\/machine\.yaml/);
    assert.equal(file(), start);
  };
  const renameSpare = async () => send({ action: "rename", tool: "claude", id: await spareId(), name: "New", revision: await revision() });
  const removeSpare = async () => send({ action: "remove", tool: "claude", id: await spareId(), revision: await revision() });

  // 1. A list between brackets over several lines: a rename leaves it alone, a change of the list is refused.
  const brackets = `version: 1\nagentHomes:\n  claude:\n    extraHomes: [\n      ${K}, # kept\n      ${S} # spare\n    ]\n`;
  fs.writeFileSync(machine, brackets);
  const bracketsSpare = (await load()).rows.filter((r) => r.agent === "claude").at(-1)!.id;
  assert.equal((await send({ action: "rename", tool: "claude", id: bracketsSpare, name: "New", revision: await revision() })).status, 200);
  assert.equal(file(), `${brackets}    names:\n      ${line({ [spare]: "New" })}\n`);
  await refusedAs(brackets, async () => send({ action: "remove", tool: "claude", id: bracketsSpare, revision: await revision() }));

  // 2. A list with an entry that is no text.
  const mixed = `version: 1\nagentHomes:\n  claude:\n    extraHomes:\n      - ${K} # kept\n      - 7 # seven\n`;
  fs.writeFileSync(machine, mixed);
  assert.equal((await addSpare()).status, 200, res.error);
  assert.equal(file(), `${mixed}      ${line([spare])}\n    names:\n      ${line({ [spare]: "Spare" })}\n`);

  // 3. The whole file between braces, and one that ends in a text block that keeps its blank lines.
  fs.writeFileSync(machine, `{ version: 1, agentHomes: { claude: { extraHomes: [${S}] } } } # mine\n`);
  const braced = file();
  const bracedSpare = (await load()).rows.filter((r) => r.agent === "claude").at(-1)!.id;
  await refusedAs(braced, async () => send({ action: "rename", tool: "claude", id: bracedSpare, name: "New", revision: await revision() }));
  await refusedAs("# mine\nversion: 1\nnote: |+\n  kept\n\n\n", () => addSpare());

  // 4. The last home goes: only its own lines, and those of the keys that are empty then.
  fs.writeFileSync(machine, `version: 1\nagentHomes:\n  claude:\n    extraHomes:\n      - ${S}\n      # inside the list\n\n# the next section\nlast: 1\n`);
  const last = (await load()).rows.filter((r) => r.agent === "claude").at(-1)!.id;
  assert.equal((await send({ action: "remove", tool: "claude", id: last, revision: await revision() })).status, 200);
  assert.equal(file(), "version: 1\n      # inside the list\n\n# the next section\nlast: 1\n");

  // Links inside a home are not followed, so the home says that they are there. A junction needs no rights on Windows.
  const linked = path.join(user, "linked", "claude");
  write(path.join(linked, "projects", "REAL", "one.jsonl"));
  write(path.join(user, "elsewhere", "two.jsonl"));
  fs.symlinkSync(path.join(user, "elsewhere"), path.join(linked, "projects", "LINKED"), "junction");
  if (process.platform !== "win32") fs.symlinkSync(path.join(user, "elsewhere", "two.jsonl"), path.join(linked, "projects", "REAL", "two.jsonl"));
  const links = process.platform === "win32" ? 1 : 2;
  assert.deepEqual([readHome("claude", linked).sessions, readHome("claude", linked).links], [1, links]);
  own({ extraHomes: [linked], names: { [linked]: "Linked" } });
  assert.match((await load()).partial.find((p) => p.name === "Claude Code, Linked")!.reason, new RegExp(`^${links} links? in this home (is|are) not followed`));

  // A listed folder that never answers where it leads holds up an addition for a second, not for good.
  own({ extraHomes: [more] });
  const realpath = fs.promises.realpath;
  mock.method(fs.promises, "realpath", ((dir: string) => (dir === more ? new Promise(() => {}) : realpath(dir))) as typeof fs.promises.realpath);
  // The limit's timer keeps no process alive, as a server does here; without this the test would just end.
  const alive = setInterval(() => {}, 100);
  try {
    assert.equal((await addSpare()).status, 200, res.error);
  } finally {
    clearInterval(alive);
    mock.restoreAll();
  }

  // Another writer at work: 409, and the file is as it was.
  own({ extraHomes: [more] });
  const lock = path.join(ws, ".dodd", "locks", "project-identity.lock");
  assert.ok(takeLock(lock, { pid: process.pid }).ok);
  try {
    res = await addSpare();
    assert.equal(res.status, 409);
    assert.match(res.error!, /Something else is writing/);
  } finally {
    releaseLock(lock);
  }
  // Two additions read the same file; the one that writes second is told.
  const second409 = await revision();
  const other = path.join(user, "other", "claude");
  fs.mkdirSync(other, { recursive: true });
  const two = await Promise.all([spare, other].map((folder, i) => send({ ...add, name: `Two ${i}`, folder, revision: second409 })));
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409], JSON.stringify(two));

  // A body over the limit is no change, however good the rest of it is.
  own({ extraHomes: [more] });
  assert.equal((await addSpare({ padding: "x".repeat(8_200) })).status, 400);
  assert.deepEqual(tool().extraHomes, [more]);

  // Damaged and not allowed: named, never written over. Missing alone is an empty list.
  for (const broken of ["agentHomes: [\n", "version: 1\nagentHomes:\n  claude:\n    extraHomes: not-a-list\n"]) {
    fs.writeFileSync(machine, broken);
    res = await send({ ...add, revision: await revision() });
    assert.equal(res.status, 422);
    assert.match(res.error!, /machine\.yaml/);
    assert.equal(file(), broken);
  }
  fs.writeFileSync(machine, "agentHomes: [\n");
  assert.deepEqual([(await load()).writable, (await load()).settingsUnread], [false, true]);
  fs.rmSync(machine);
  fs.mkdirSync(machine);
  assert.deepEqual([(await load()).writable, (await load()).settingsUnread], [false, true], "what can't be read is not empty");
  assert.equal((await send(add)).status, 422);
  fs.rmdirSync(machine);
  assert.deepEqual([(await load()).writable, (await load()).settingsUnread], [true, false]);

  // A workspace that reads only its own sessions changes nothing.
  process.env.DODD_SESSION_SOURCE = "workspace";
  assert.equal((await send(add)).status, 403);
  assert.deepEqual([(await load()).writable, (await load()).scoped], [false, true]);
  assert.ok(!fs.existsSync(machine));
  delete process.env.DODD_SESSION_SOURCE;
}

/** What the checkout holds of a workspace: this test must not add to it. */
function checkoutState(): string[] {
  const dir = path.join(HERE, "..", "..", "..", ".dodd");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map(String).sort().map((name) => `${name} ${fs.statSync(path.join(dir, name)).mtimeMs}`);
}

async function main() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-providers-homes-")));
  const env = { ...process.env };
  const before = checkoutState();
  process.env.DODD_HOME = path.join(root, "ws");
  try {
    names();
    await states(root);
    days(root);
    lists(root);
    await page(root);
    await changes(root);
  } finally {
    // Before the environment is put back: what is closed here is opened first, in the workspace that it names.
    const { closeContentWatchers } = await import("../lib/content-watch");
    closeContentWatchers();
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    process.env = env;
    fs.rmSync(root, { recursive: true, force: true });
  }
  assert.deepEqual(checkoutState(), before, "the checkout is as it was");
  console.log("providers homes: states, names, lists, counts, a home that hangs and no full path passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
