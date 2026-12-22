// What Providers (/system?tab=providers) says of the agent tools' homes: the state of each, its short name and folder, what is wrong in
// the owner's list, the counts and the newest time, and that no full path leaves the server. Made-up homes under the temp folder only.
//   node --conditions=react-server --import tsx scripts/providers-homes.selftest.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { furtherHomes, homeNames, readHome, shortFolder } from "../lib/data/session-homes";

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
  const nothing = { sessions: null, last: null, unread: 0 };
  const old = new Date("2026-12-01T10:00:00Z");
  const newest = new Date("2026-12-06T09:30:00Z");

  write(at("claude", "projects", "ATLAS", "one.jsonl"), newest);
  write(at("claude", "projects", "NOVA", "two.jsonl"), old);
  write(at("claude", "projects", "NOVA", "notes.txt"), new Date("2026-12-09T00:00:00Z"));
  write(at("claude", "projects", "NOVA", "two", "subagents", "deep.jsonl"), new Date("2026-12-09T00:00:00Z"));
  assert.deepEqual(await readHome("claude", at("claude")), { state: "readable", sessions: 2, last: newest.getTime(), unread: 0 }, "the newest change of a session, also in a folder that is older");
  write(at("codex", "sessions", "2026", "12", "01", "rollout-a.jsonl"), newest);
  write(at("codex", "sessions", "2026", "12", "06", "rollout-b.jsonl"), old);
  write(at("codex", "sessions", "2026", "12", "06", "other.jsonl"), new Date("2026-12-09T00:00:00Z"));
  assert.deepEqual(await readHome("codex", at("codex")), { state: "readable", sessions: 2, last: newest.getTime(), unread: 0 }, "an old session that was taken up again is the newest");
  write(at("agy", "antigravity", "brain", "one", ".system_generated", "logs", "transcript.jsonl"), old);
  fs.mkdirSync(at("agy", "antigravity", "brain", "no-transcript"), { recursive: true });
  assert.deepEqual(await readHome("antigravity", at("agy")), { state: "readable", sessions: 1, last: old.getTime(), unread: 0 });

  fs.mkdirSync(at("empty", "projects"), { recursive: true });
  assert.deepEqual(await readHome("claude", at("empty")), { state: "readable", sessions: 0, last: null, unread: 0 }, "0 only where the folder was read");
  assert.deepEqual(await readHome("claude", at("gone")), { state: "missing", ...nothing });
  assert.deepEqual(await readHome("codex", at("empty")), { state: "noSessionFolder", ...nothing }, "Claude Code's home is no home of Codex");
  write(at("file", "projects"));
  assert.deepEqual(await readHome("claude", at("file")), { state: "unreadable", ...nothing });
  assert.deepEqual(await readHome("claude", at("file", "projects")), { state: "unreadable", ...nothing }, "a home that is a file, as on Sessions");

  // Rights: Windows has no chmod, and root may read everything.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = at("claude", "projects", "NOVA");
    fs.chmodSync(locked, 0);
    try {
      assert.deepEqual(await readHome("claude", at("claude")), { state: "readable", sessions: 1, last: newest.getTime(), unread: 1 });
      fs.renameSync(at("claude", "projects", "ATLAS"), at("ATLAS"));
      assert.deepEqual(await readHome("claude", at("claude")), { state: "unreadable", ...nothing }, "nothing could be read: not 0");
    } finally {
      fs.chmodSync(locked, 0o755);
    }
    fs.chmodSync(at("empty", "projects"), 0);
    try {
      assert.deepEqual(await readHome("claude", at("empty")), { state: "unreadable", ...nothing });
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
    assert.equal((await readHome("claude", at("many"))).sessions, 600);
    assert.deepEqual([listed.mock.callCount(), asked.mock.callCount(), ...opened.map((m) => m.mock.callCount())], [4, 601, 0, 0]);
  } finally {
    mock.restoreAll();
  }
}

function lists(root: string) {
  const at = (n: number) => path.join(root, "list", String(n));
  const primary = at(0);
  for (let i = 0; i <= 12; i++) fs.mkdirSync(path.join(at(i), "projects"), { recursive: true });
  assert.deepEqual(furtherHomes("claude", undefined, primary), { listed: [], used: [], skipped: {} });
  assert.deepEqual(furtherHomes("claude", "not/a/list", primary).skipped, { noList: 1 });
  assert.deepEqual(furtherHomes("claude", [at(2), "relative/dir", at(99), 7, primary, at(1), `${at(2)}${path.sep}`, at(99)], primary), {
    listed: [at(2), at(99), at(1)], used: [at(2), at(1)], skipped: { notAbsolute: 2, repeated: 3 },
  }, "in the order of the file, also one that is missing");
  const many = furtherHomes("claude", [at(99), ...Array.from({ length: 12 }, (_, i) => at(i + 1))], primary);
  assert.deepEqual([many.listed.length, many.used.length, many.skipped], [11, 10, { overLimit: 2 }], "a missing one takes no place of the ten");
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
  const load = async () => {
    const view = await loadProvidersPage();
    const said = JSON.stringify(view);
    assert.ok(!said.includes(JSON.stringify(root).slice(1, -1)) && !said.includes(path.basename(root)) && !said.includes("avery-lane"), `no full path: ${said}`);
    return view;
  };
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
  assert.deepEqual(expectedHomes(), { claude: 3, codex: 2, antigravity: 1 });
  assert.deepEqual(sessionAgentTabs().map((t) => [t.id, t.count]), [["claude", 2]], "Sessions still reads only the homes that hold sessions");
  assert.deepEqual(fs.readdirSync(path.dirname(machine)), ["machine.yaml"], "reading writes nothing");

  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const locked = path.join(user, ".claude", "projects", "NOVA");
    fs.mkdirSync(locked, { mode: 0 });
    const part = await load();
    fs.rmdirSync(locked);
    assert.deepEqual(part.partial.map((p) => p.name), ["Claude Code, Default"]);
    assert.match(part.partial[0]!.reason, /^1 folder in this home can't be read, so there may be more sessions/);
  }

  fs.writeFileSync(machine, "agentHomes: [\n");
  const broken = await load();
  assert.deepEqual([lines(broken), broken.settingsUnread, broken.skipped], [defaults, true, {}], "a file that can't be read leaves the default homes");

  // Everything fails: said without the system's words, which name the folder.
  mock.method(os, "homedir", () => { throw Object.assign(new Error(`EACCES: ${user}`), { code: "EACCES" }); });
  try {
    const failed = await load();
    assert.deepEqual([failed.rows, failed.error?.name], [[], "Homes"]);
    assert.match(failed.error!.reason, /can't be read \(EACCES\)/);
  } finally {
    mock.restoreAll();
  }

  // A workspace of its own reads its own homes only, also when the private file is broken.
  process.env.DODD_SESSION_SOURCE = "workspace";
  const own = await load();
  assert.deepEqual([own.settingsUnread, own.rows.map((r) => [r.name, r.folder])], [false, ["claude", "codex", "antigravity"].map((a) => ["Default", `.dodd/provider-homes/${a}`])]);
}

async function main() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-providers-homes-")));
  const env = { ...process.env };
  try {
    names();
    await states(root);
    lists(root);
    await page(root);
    console.log("providers homes: states, names, lists, counts and no full path passed");
  } finally {
    process.env = env;
    const { closeContentWatchers } = await import("../lib/content-watch");
    closeContentWatchers();
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
