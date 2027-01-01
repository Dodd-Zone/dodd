#!/usr/bin/env node
// Self-test for the presence feed: packages/core-lib/src/presence.mjs (states,
// throttling, lazy pruning, notes, git info from files) and the writes the
// lessons hook makes from its session-start, prompt, tool and stop entry points
// (fake payloads, temp workspaces; never the real one).
//
//   node plugins/dodd/hooks/presence.selftest.mjs
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gitInfo, listPresence, presenceState, readPresence, setPresenceNote, siblingLine, touchPresence } from "../../../packages/core-lib/src/presence.mjs";
import { check, pass, total } from "../../../packages/core-lib/src/selftest-check.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "lessons-hook.mjs");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "presence-selftest-"));
const mkWs = (name) => {
  const ws = path.join(tmp, name);
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `instance:\n  name: ${name}\n  kind: personal\n`);
  return ws;
};
const S1 = "aaaaaaaa-1111-4111-8111-111111111111";
const S2 = "bbbbbbbb-2222-4222-8222-222222222222";
const S3 = "cccccccc-3333-4333-8333-333333333333";
const T0 = Date.parse("2026-11-08T10:00:00.000Z");
const MIN = 60_000;

try {
  // ---------------------------------------------------------------- library
  const wsL = mkWs("lib");
  const st = path.join(wsL, ".dodd");
  touchPresence(st, { session: S1, event: "start", now: T0 });
  touchPresence(st, { session: S2, event: "start", now: T0 });
  check("two sessions -> two files", fs.readdirSync(path.join(st, "presence")).filter((f) => f.endsWith(".json")).length === 2);
  check("fresh: both working", listPresence(st, { now: T0 + MIN }).every((r) => r.state === "working"));
  touchPresence(st, { session: S2, event: "stop", now: T0 + 2 * MIN });
  check("a stop makes a session idle at once", listPresence(st, { now: T0 + 3 * MIN }).find((r) => r.session === S2)?.state === "idle");
  check("after 11 min with no event: idle", presenceState(readPresence(st, S1), T0 + 11 * MIN) === "idle");
  check("after 3 h: stale, hidden unless include_stale", listPresence(st, { now: T0 + 180 * MIN }).length === 0 && listPresence(st, { now: T0 + 180 * MIN, includeStale: true }).every((r) => r.state === "stale"));
  check("include_idle false hides idle sessions", listPresence(st, { now: T0 + 30 * MIN, includeIdle: false }).length === 0);
  listPresence(st, { now: T0 + 25 * 60 * MIN });
  check("after 24 h: the next reader deletes the files (lazy pruning)", fs.readdirSync(path.join(st, "presence")).filter((f) => f.endsWith(".json")).length === 0);

  // throttle: 100 prompt/tool events within a minute -> one write
  touchPresence(st, { session: S3, event: "start", now: T0 });
  const file = path.join(st, "presence", `${S3}.json`);
  fs.utimesSync(file, new Date(T0), new Date(T0));
  let writes = 0;
  // The throttle reads the file's mtime against `now`, so the clock is real here.
  const realNow = Date.now();
  fs.utimesSync(file, new Date(realNow - 2 * MIN), new Date(realNow - 2 * MIN));
  for (let i = 0; i < 100; i++) if (touchPresence(st, { session: S3, event: i % 2 ? "tool" : "prompt", now: realNow + i * 500 }).written) writes++;
  check("100 prompt/tool events in under a minute -> one write", writes === 1, String(writes));
  check("start and stop always write", touchPresence(st, { session: S3, event: "stop", now: realNow + 1000 }).written && touchPresence(st, { session: S3, event: "start", now: realNow + 1001 }).written);

  // notes
  setPresenceNote(st, S3, { doing: "x".repeat(500), next: "ship U2", task: "T-0062" }, { now: realNow });
  let rec = readPresence(st, S3);
  check("presence_set note: capped at 200, task kept, hook fields kept", rec.note.doing.length === 200 && rec.note.next === "ship U2" && rec.task === "T-0062" && rec.startedAt);
  setPresenceNote(st, S3, { doing: null }, { now: realNow });
  touchPresence(st, { session: S3, event: "stop", now: realNow + 2000 });
  rec = readPresence(st, S3);
  check("null clears one field, the rest stays across hook writes", rec.note.doing === undefined && rec.note.next === "ship U2" && rec.task === "T-0062");

  // git info from files: a clone and a worktree of it
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1" };
  const repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, env: gitEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git(repo, "init", "-q", "-b", "stage");
  git(repo, "remote", "add", "origin", "git@github-alias:Dodd-Zone/dodd.git");
  fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "init");
  const wt = path.join(tmp, "wt-feat");
  git(repo, "worktree", "add", "-q", "-b", "feat/x", wt);
  fs.mkdirSync(path.join(wt, "sub"));
  const gi = gitInfo(path.join(wt, "sub"));
  const gm = gitInfo(repo);
  check("gitInfo in a worktree subfolder: root, branch, owner/name, the clone's common dir", gi.worktree === fs.realpathSync.native(wt) && gi.branch === "feat/x" && gi.repo === "Dodd-Zone/dodd" && gi.gitDir === fs.realpathSync.native(path.join(repo, ".git")), gi);
  check("gitInfo in the clone: same common dir, its own branch", gm.branch === "stage" && gm.gitDir === gi.gitDir, gm);

  // ---------------------------------------------------------------- the hook
  const wsA = mkWs("alpha");
  const wsB = mkWs("beta");
  const baseEnv = (ws) => {
    const env = { ...process.env, DODD_HOME: ws, DODD_LESSONS_STOP: "0", DODD_LESSONS_SELFCHECK: "0", DODD_CLAUDE_JSON: path.join(tmp, "no-claude.json") };
    for (const k of ["JARVIS_HOME", "CLAUDE_CODE_SESSION_ID", "DODD_PRESENCE", "DODD_LESSONS", "DODD_LESSONS_TOOL", "DODD_HARNESS"]) delete env[k];
    return env;
  };
  const hook = (ws, mode, payload, env = {}) => {
    const r = spawnSync(process.execPath, [HOOK, mode], { input: JSON.stringify(payload), encoding: "utf8", env: { ...baseEnv(ws), ...env }, timeout: 30_000 });
    let out = null;
    try {
      out = r.stdout ? JSON.parse(r.stdout) : null;
    } catch {
      out = { raw: r.stdout };
    }
    return { status: r.status, out, stderr: r.stderr };
  };
  const SECRET = { prompt: "PROMPT-zz-do-not-store", session_title: "TITLE-zz-do-not-store", last_assistant_message: "LAST-zz-do-not-store" };
  const stA = path.join(wsA, ".dodd");

  let r = hook(wsA, "session-start", { session_id: S1, cwd: wt, source: "startup", hook_event_name: "SessionStart", ...SECRET });
  const p1 = readPresence(stA, S1);
  check("session-start writes the presence file with repo, branch, worktree, harness, instance", r.status === 0 && p1?.branch === "feat/x" && p1?.repo === "Dodd-Zone/dodd" && p1?.harness === "claude-code" && p1?.instance === "alpha" && p1?.lastEvent === "start", { p1, r });
  check("no sibling line when alone", !JSON.stringify(r.out ?? "").includes("also on"), JSON.stringify(r.out));
  const wsCrlf = mkWs("crlf");
  fs.writeFileSync(path.join(wsCrlf, "dodd.config.yaml"), "# mine\r\ninstance:\r\n  kind: personal\r\n  name: beta.pc\r\njobs:\r\n  name: other\r\n");
  hook(wsCrlf, "session-start", { session_id: S1, cwd: wsCrlf, source: "resume", ...SECRET });
  check("the instance name is found on the last line of its block in a config with Windows line endings", readPresence(path.join(wsCrlf, ".dodd"), S1)?.instance === "beta.pc", readPresence(path.join(wsCrlf, ".dodd"), S1));
  r = hook(wsA, "session-start", { session_id: S2, cwd: repo, source: "startup", ...SECRET });
  const ctx = r.out?.hookSpecificOutput?.additionalContext ?? "";
  check("a second session on the same repo (another checkout of it) is told who else is there", /also on Dodd-Zone\/dodd now: aaaaaaaa feat\/x/.test(ctx), ctx || JSON.stringify(r));
  hook(wsA, "prompt", { session_id: S1, cwd: wt, ...SECRET });
  hook(wsA, "tool", { session_id: S1, cwd: wt, tool_name: "Bash", tool_input: { command: "ls" } });
  const before = fs.statSync(path.join(stA, "presence", `${S1}.json`)).mtimeMs;
  for (let i = 0; i < 3; i++) hook(wsA, i % 2 ? "tool" : "prompt", { session_id: S1, cwd: wt, tool_name: "Bash", tool_input: { command: "ls" }, ...SECRET });
  check("prompt/tool hook calls within a minute of a write do not rewrite the file", fs.statSync(path.join(stA, "presence", `${S1}.json`)).mtimeMs === before);
  hook(wsA, "stop", { session_id: S1, cwd: wt, stop_hook_active: false, ...SECRET });
  check("stop sets lastEvent stop (idle)", readPresence(stA, S1)?.lastEvent === "stop" && listPresence(stA).find((x) => x.session === S1)?.state === "idle");

  const dump = [path.join(stA, "presence"), path.join(stA, "activity")].flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), "utf8")) : [])).join("\n");
  check("no prompt, session title or last assistant message in any presence or activity file", !/PROMPT-zz|TITLE-zz|LAST-zz/.test(dump));
  const acts = fs.readFileSync(path.join(stA, "activity", `${new Date().toISOString().slice(0, 7)}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.kind === "session.started");
  check("one session.started line per new session (source startup)", acts.length === 2 && acts[0].ref === S1, acts);
  hook(wsA, "session-start", { session_id: S1, cwd: wt, source: "resume" });
  const acts2 = fs.readFileSync(path.join(stA, "activity", `${new Date().toISOString().slice(0, 7)}.jsonl`), "utf8").trim().split("\n").filter((l) => l.includes("session.started"));
  check("a resume writes no new session.started", acts2.length === 2);

  hook(wsB, "session-start", { session_id: S3, cwd: wt, source: "startup" });
  check("two workspaces stay apart: a session in one never appears in the other", listPresence(stA).every((x) => x.session !== S3) && listPresence(path.join(wsB, ".dodd")).map((x) => x.session).join() === S3);
  hook(wsB, "prompt", { session_id: "not a session id!", cwd: wt });
  check("a payload without a valid session id writes nothing", listPresence(path.join(wsB, ".dodd")).length === 1);
  hook(wsA, "session-start", { session_id: "dddddddd-4444-4444-8444-444444444444", cwd: wt, source: "startup" }, { DODD_PRESENCE: "0" });
  check("DODD_PRESENCE=0 turns it off", !readPresence(stA, "dddddddd-4444-4444-8444-444444444444"));
  hook(wsA, "session-start", { session_id: "eeeeeeee-5555-4555-8555-555555555555", cwd: wt, source: "startup" }, { DODD_HARNESS: "codex" });
  check("DODD_HARNESS names the harness (codex)", readPresence(stA, "eeeeeeee-5555-4555-8555-555555555555")?.harness === "codex");
  check("siblingLine names a codex session's harness", /\(codex\)/.test(siblingLine(stA, readPresence(stA, S2)) ?? ""));

  // ---------------------------------------------------------------- Dodd is off
  const wsO = mkWs("off");
  const run = path.join(wsO, ".dodd", "run");
  const server = net.createServer();
  const port = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const harnesses = { "lessons-hook.mjs": "session_id", "codex-hook.mjs": "session_id", "agy-hook.mjs": "conversationId" };
  const said = (script) => {
    const r = spawnSync(process.execPath, [path.join(HERE, script), "session-start", "--ws", wsO], {
      input: JSON.stringify({ [harnesses[script]]: S1, cwd: wsO, source: "startup" }), encoding: "utf8", env: { ...process.env, DODD_HOME: wsO, DODD_PRESENCE: "0" } });
    return r.stdout;
  };
  const OFF = `The Dodd dashboard is off (nothing answers on port ${port})`;
  check("a workspace whose dashboard never ran: no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
  fs.mkdirSync(run, { recursive: true });
  fs.writeFileSync(path.join(run, "dashboard-owner.json"), JSON.stringify({ port }));
  check("the dashboard's port answers: no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
  await new Promise((resolve) => server.close(resolve));
  for (const script of Object.keys(harnesses)) {
    const out = said(script);
    check(`${script}: after a restart the session start says that Dodd is off, and the command`, out.includes(OFF) && out.includes(`dodd start --background --port ${port}`), out);
  }
  // Only what the port check knows: Dodd's tools may work all the same, so the line says nothing about them.
  const line = JSON.parse(said("lessons-hook.mjs")).hookSpecificOutput.additionalContext.split("\n").find((l) => l.includes(OFF));
  check("the line says that the dashboard is off and how to start it, and nothing else", line === `${OFF}: tell the user once that \`dodd start --background --port ${port} --ws "${wsO}"\` starts it.`, line);
  fs.mkdirSync(path.join(stA, "run"), { recursive: true });
  fs.writeFileSync(path.join(stA, "run", "dashboard-owner.json"), JSON.stringify({ port }));
  const both = JSON.stringify(hook(wsA, "session-start", { session_id: S2, cwd: wt, source: "startup" }).out ?? "");
  check("the line has its own block before the lessons, so it doesn't fall out when the room is short", both.includes(OFF) && both.indexOf(OFF) < both.indexOf("Dodd lessons (") && both.indexOf("Dodd lessons (") < both.indexOf("also on"), both);
  check("the command names the workspace", JSON.parse(said("lessons-hook.mjs")).hookSpecificOutput.additionalContext.includes(`--ws "${wsO}"`));
  const record = (fields) => fs.writeFileSync(path.join(run, "dashboard-owner.json"), JSON.stringify({ port, ...fields }));
  record({ owner: { pid: process.pid } });
  check("the launcher runs and is still starting: no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
  record({ workspace: "/somewhere/else" });
  check("the record of another system (WSL, a shared folder): no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
  record({});
  const other = net.createServer();
  const otherPort = await new Promise((resolve) => other.listen(0, "127.0.0.1", () => resolve(other.address().port)));
  fs.writeFileSync(path.join(run, "status.json"), JSON.stringify({ roles: { web: { port: otherPort } } }));
  check("an old record, and the port of the last status answers: no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
  await new Promise((resolve) => other.close(resolve));
  fs.rmSync(path.join(run, "dashboard-owner.json"));
  fs.writeFileSync(path.join(run, "status.json"), JSON.stringify({ roles: { web: { port } } }));
  check("after an ordinary shutdown the port comes from the last status", said("lessons-hook.mjs").includes(OFF));
  fs.writeFileSync(path.join(wsO, ".dodd", "staging.json"), "{}");
  check("a staging copy: no word about it", !said("lessons-hook.mjs").includes("dashboard is off"));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${pass}/${total} presence checks passed`);
process.exit(pass === total ? 0 : 1);
