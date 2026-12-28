// @selftest react-server
// The list of past updates on a made-up workspace (lib/update-history.ts, lib/data/update-history.ts,
// GET /api/install/history): every outcome, two attempts in one second, older and torn receipts, the counts
// beside the Feed's, what a reason and a name may say, and each source broken in turn. Temp workspace only; no updater runs.
//
//   node --conditions=react-server --import tsx scripts/update-history.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { UpdateHistory, UpdateReceipts } from "../lib/update-history";

const SELF = fileURLToPath(import.meta.url);
const CHILD = process.argv.includes("--child");
const workspace = CHILD ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(os.tmpdir(), "dodd-history-"));
process.env.DODD_HOME = workspace;
delete process.env.DODD_WORKSPACE;

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text));
};
const drop = (rel: string) => fs.rmSync(at(rel), { recursive: true, force: true });
/** `second` seconds after a fixed start. */
const time = (second: number, ms = 0) => new Date(Date.UTC(2026, 0, 1, 0, 0, second, ms)).toISOString();

/** One dashboard attempt: a file for each step, as ops/scripts/update.mjs writes them. */
function attempt(name: string, states: string[], second: number, extra: object = {}, ms = 0) {
  states.forEach((state, i) => put(`.dodd/updates/history/${name}-1-${i + 1}.json`, {
    schema: 1, source: "updater", attempt: name, startedAt: time(second, ms), state, at: time(second + i, ms), what: ["core 0.1.0 -> 0.2.0"],
    ...(i === states.length - 1 ? extra : {}),
  }));
}
function terminal(name: string, state: string, second: number, extra: object = {}) {
  put(`.dodd/upgrades/${name}.json`, {
    schema: 1, source: "cli", state, startedAt: time(second), at: time(second + 1), parentAttempt: null,
    before: [{ name: "core", version: "0.2.0" }, { name: "dodd-acme", version: "1.0.0" }],
    after: [{ name: "core", version: state === "updated" ? "0.3.0" : "0.2.0" }, { name: "dodd-acme", version: "1.0.0" }],
    ...extra,
  });
}

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`[update-history selftest] OK   ${name}`); };

async function main() {
  put("dodd.config.yaml", "jobs: {}\n");
  put("content/README.md", "# Made up\n");
  const { loadUpdateHistory, recordNotStarted } = await import("../lib/data/update-history");
  const { REASONS, updateHistoryRows } = await import("../lib/update-history");
  const { GET } = await import("../app/api/install/history/route");
  const { loadFeed } = await import("../lib/data/feed");
  if (CHILD) return void process.stdout.write(JSON.stringify(loadUpdateHistory(100)));
  const get = async (query = "") => {
    const r = await GET(new Request(`http://127.0.0.1/api/install/history${query}`));
    return { status: r.status, cache: r.headers.get("cache-control"), body: (await r.json()) as UpdateHistory & { error?: string } };
  };
  const all = () => loadUpdateHistory(100);
  const row = (id: string) => all().rows.find((r) => r.id === id);
  const brief = (h: UpdateHistory) => h.rows.map((r) => `${r.id}=${r.outcome}`);
  /** The row of an attempt with one receipt. */
  const one = (error: unknown, state = "failed", extra: object = {}) =>
    updateHistoryRows({ updater: [{ file: "a-1-1.json", receipt: { source: "updater", attempt: "a", state, at: time(1), what: ["core 0.1.0 -> 0.2.0"], error, ...extra } }], cli: [] } as unknown as UpdateReceipts).rows[0]!;
  const OTHER = "The update failed. Its record has the details.";

  await check("a fresh workspace: nothing, no check yet, nothing unread; a bad limit is refused", async () => {
    const r = await get();
    assert.deepEqual([r.status, r.cache, r.body], [200, "no-store", { rows: [], total: 0, lastCheck: null, unread: [] }]);
    for (const query of ["?limit=0", "?limit=101", "?limit=1.5", "?limit=x", "?limit="]) assert.equal((await get(query)).status, 400, query);
  });

  attempt("done", ["preparing", "stopping", "upgrading", "starting", "updated"], 10);
  attempt("broke", ["preparing", "failed"], 20, { error: `pnpm install failed in ${at("versions/core@0.2.0")}` });
  attempt("back", ["preparing", "stopping", "upgrading", "rolling-back", "rolled-back"], 30, { error: "the new release did not start" });
  attempt("half", ["preparing", "rollback-incomplete"], 40);
  attempt("again", ["stopping", "starting", "restarted"], 50, { what: [] });
  attempt("held", ["blocked"], 60, { blockers: ["node.exe (pid 1): D:\\dodd\\x.js", "cmd.exe (pid 2): y"] });
  attempt("died", ["preparing", "stopping", "upgrading"], 70);
  attempt("idle", ["up-to-date"], 80, { what: [] });
  terminal("t-done", "updated", 100);
  terminal("t-broke", "failed", 110, { error: "Rolled back: the previous release set is back in place." });
  terminal("t-none", "up-to-date", 120);
  terminal("t-no", "cancelled", 130);

  await check("every outcome, one row per attempt, newest first; nothing to do is no row", () => {
    const h = all();
    assert.deepEqual(brief(h), ["terminal:t-broke=failed", "terminal:t-done=updated", "dashboard:died=stopped", "dashboard:held=blocked", "dashboard:again=restarted",
      "dashboard:half=rollback-incomplete", "dashboard:back=rolled-back", "dashboard:broke=failed", "dashboard:done=updated"]);
    assert.deepEqual([h.total, h.unread], [9, []]);
    assert.deepEqual(row("dashboard:done"), { id: "dashboard:done", at: time(14), by: "dashboard", kind: "update", outcome: "updated", what: [{ name: "core", from: "0.1.0", to: "0.2.0" }], reason: null });
    assert.deepEqual(row("terminal:t-done"), { id: "terminal:t-done", at: time(101), by: "terminal", kind: "update", outcome: "updated", what: [{ name: "core", from: "0.2.0", to: "0.3.0" }], reason: null });
    assert.equal(row("dashboard:broke")!.reason, "The new release could not be installed or did not pass its check.");
    assert.equal(row("dashboard:held")!.reason, "A running program or another installer was in the way.");
    assert.equal(row("terminal:t-broke")!.reason, "The update was rolled back: the previous release is in place.");
    assert.deepEqual(row("terminal:t-broke")!.what, []);
  });

  await check("an attempt whose last step is less than 30 minutes old is running, an older one stopped", () => {
    const step = (at: string, last: boolean, statusUnread = false) => updateHistoryRows({ updater: [{ file: "status.json", ...(last ? { last: true } : {}), receipt: { source: "updater", attempt: "a", state: "upgrading", at } }], statusUnread, cli: [] }).rows[0]!.outcome;
    // A negative age is a step ahead of the clock: written before the clock was set back.
    for (const [minutes, outcome] of [[1, "running"], [29, "running"], [31, "stopped"], [-4, "running"], [-6, "stopped"], [-40 * 24 * 60, "stopped"]] as const) {
      const at = new Date(Date.now() - minutes * 60_000).toISOString();
      assert.equal(step(at, true), outcome, `${minutes} minutes`);
      // The alert and the buttons go by the status file, so a receipt alone is no update at work.
      assert.equal(step(at, false), "stopped", `${minutes} minutes, and the status file is of another attempt`);
      assert.equal(step(at, false, true), outcome === "running" ? "unknown" : outcome, `${minutes} minutes, and the status file can't be used`);
    }
  });

  await check("a reason is a sentence of the table: each part gives its row, and the row higher up wins", () => {
    REASONS.forEach(([says, ...parts], i) => {
      const below = REASONS.slice(i + 1).flatMap(([, ...p]) => p).join(" ");
      for (const part of parts) assert.equal(one(`x ${part} y ${below}`).reason, says, part);
    });
    for (const [error, says] of [
      ["git could not list the release tags, so whether there is a newer release is not known", "The releases could not be fetched."],
      ["not upgrading:\n- whether /org/dodd-core has uncommitted changes is not known: git status failed (git wrote more than 64 MB). Run git status there", "Git could not read the core or a pack, so nothing was changed."],
      ["the changelog of pack acme v1.1.0 could not be read, so what it needs from you is not known (fatal: bad object). Nothing was changed", "Git could not read the core or a pack, so nothing was changed."],
      ["the new release did not start: no listener; the rollback left files a migration changed (x)", "The rollback left files that a migration had changed. They have to be restored or kept."],
      ["the new release did not start (no listener), and its rollback did not finish (x)", "The update failed, and the way back did not finish. Its record says how to recover."],
      ["the new release did not start: dashboard did not listen on port 38472 within 30 seconds", "The new release did not start, so the previous one runs again."],
      ["doctor exited 1 (failed: comm folder); restart failed: dashboard did not listen on port 38472", "The dashboard did not start again."],
      ["workspace migrations exited 1. Rolled back: the previous release set is back in place.", "The workspace's migrations failed."],
      ["not upgrading:\n- /srv/x is on feat/y, not main\n- these run from the checkouts being upgraded; stop them", "The core or a pack has changes of its own, or is on another branch."],
    ]) assert.equal(one(error).reason, says, error);
  });

  await check("what the table doesn't know is named by its outcome only", () => {
    for (const [state, says] of [
      ["failed", OTHER], ["rolled-back", "The update was rolled back. Its record has the details."],
      ["rollback-incomplete", "The rollback did not finish. Its record has the details."], ["blocked", "The update could not start. Its record has the details."],
      ["upgrading", "The update reported a problem. Its record has the details."], ["updated", "The update reported a problem. Its record has the details."],
    ]) assert.equal(one("something new", state).reason, says, state);
    assert.deepEqual([one(undefined).reason, one("").reason, one({ toString: "x" }).reason], [null, null, OTHER]);
    // A restart installs nothing, and an updater that stopped before it had a plan never wrote which of the two it was.
    assert.deepEqual([[], undefined].map((what) => { const r = one("something new", "failed", { what }); return [r.kind, r.reason]; }), [["restart", "The restart failed. Its record has the details."], ["either", "The update or restart failed. Its record has the details."]]);
    assert.deepEqual([one(undefined, "updated", { what: undefined }).kind, one(undefined, "restarted", { what: undefined }).kind], ["update", "restart"], "an older receipt without a list");
    assert.equal(one(undefined, "updated", { unfinalized: "x" }).reason, "The new release runs, but the update was not finalized. Its record has the details.");
  });

  await check("every part of the table still stands in a writer's source", () => {
    const scripts = path.join(path.dirname(SELF), "..", "..", "..", "ops", "scripts");
    const source = ["update", "upgrade", ...["releases", "upgrade-launch", "upgrade-txn", "versions", "release-fetch", "pnpm"].map((n) => `lib/${n}`)]
      .map((f) => fs.readFileSync(path.join(scripts, `${f}.mjs`), "utf8")).join("\n");
    // Node's own words for a locked file are in no writer.
    assert.deepEqual(REASONS.flatMap(([, ...parts]) => parts).filter((part) => !/^E[A-Z]+:/.test(part) && !source.includes(part)), []);
  });

  await check("nothing of a receipt's text reaches the answer, and a huge one is quick", async () => {
    const texts = [
      "uncommitted changes in D:\\Acme Secret Client\\dodd-acme:\n M x.txt",
      "D:\\Acme Secret Client\\dodd-acme is on feat/x, not main",
      "spawn C:\\Program Files (x86)\\Git\\cmd\\git.exe ENOENT",
      `cannot open ${["C:", "Users", "Pat van Dyke", "acme"].join("\\")}`,
      "fatal: unable to access '//nas/team/dodd.git'",
      "file:///opt/acme/x and file://nas/acme/x",
      "‘/opt/acme/x’ /acme /müller/dodd/x ~/acme/dodd",
      "no /srv/Pat's files/acme/start.sh or /srv/a,b/acme/start.sh",
      "https://me:hun@ter22secret@example.com https://me:hun/ter22secret@example.com",
      "--password hunter22secret password=abc12 by DESK/patricia",
      `/acme${".".repeat(40_000)}`,
      `/acme ${"acme/x ".repeat(300_000)}`,
    ];
    const names = texts.map((error, i) => `.dodd/updates/history/leak${i}-1-1.json`);
    // What names the attempt is text of the receipt as well.
    const told = texts.flatMap((words, i) => [{ attempt: `${i} ${words}` }, { startedAt: `${i} ${words}` }]);
    told.forEach((as, i) => put(`.dodd/updates/history/named${i}-1-1.json`, { source: "updater", state: "failed", at: time(530), ...as }));
    texts.forEach((error, i) => put(names[i]!, { source: "updater", attempt: `leak${i}`, state: "failed", at: time(500 + i), what: ["core 0.1.0 -> 0.2.0"], error }));
    const from = performance.now();
    const { body } = await get("?limit=100");
    assert.ok(performance.now() - from < 2000, "quick");
    const sentences = new Set([...REASONS.map(([says]) => says), OTHER]);
    const rows = body.rows.filter((r) => r.id.startsWith("dashboard:leak"));
    assert.deepEqual([rows.length, rows.every((r) => sentences.has(r.reason!))], [texts.length, true]);
    const named = body.rows.filter((r) => r.at === time(530));
    // The same words are the same attempt, so each text is one row, and no two texts share an id.
    assert.deepEqual([new Set(named.map((r) => r.id)).size, named.every((r) => /^dashboard:[0-9a-f]{16}$/.test(r.id))], [texts.length, true]);
    assert.doesNotMatch(JSON.stringify(body), /acme secret|dodd-acme:|\/acme|secret|\/opt|\bnas\b|müller|hunter|abc12|patricia|dyke|program files|example/i);
    names.forEach(drop);
    told.forEach((_, i) => drop(`.dodd/updates/history/named${i}-1-1.json`));
  });

  await check("a name or a version that isn't one is left out, and no value makes the list fail", async () => {
    const bad = { toString: "x" };
    put(".dodd/updates/history/odd-1-1.json", { source: "updater", attempt: bad, startedAt: time(350), state: "updated", at: time(351),
      what: [bad, 7, "/opt/acme/pk 1.0.0 -> 1.1.0", "D:\\acme 1.0.0 -> 1.1.0", "my pack 1.0.0 -> 1.1.0", "dodd-acme main -> /opt/acme"] });
    put(".dodd/upgrades/odd.json", { source: "cli", state: "updated", at: time(352), parentAttempt: bad, before: [{ name: "core", version: bad }],
      after: [{ name: "core", version: "0.4.0" }, { name: "/opt/acme/pk", version: "1.0.0" }, { name: "dodd-x", version: bad }] });
    const { status, body } = await get("?limit=100");
    assert.equal(status, 200);
    assert.deepEqual(body.rows.find((r) => r.id === `dashboard:${time(350)}`)!.what, [{ name: "my pack", from: "1.0.0", to: "1.1.0" }, { name: "dodd-acme", from: null, to: null }]);
    assert.deepEqual(body.rows.find((r) => r.id === "terminal:odd")!.what, [{ name: "core", from: null, to: "0.4.0" }]);
    drop(".dodd/updates/history/odd-1-1.json");
    drop(".dodd/upgrades/odd.json");
  });

  await check("the limit cuts the rows and not the total", async () => {
    const r = await get("?limit=2");
    assert.deepEqual([r.body.rows.map((x) => x.id), r.body.total], [["terminal:t-broke", "terminal:t-done"], 9]);
  });

  await check("a terminal run that was a step of a dashboard attempt is one row, not two", () => {
    terminal("n-named", "updated", 11, { parentAttempt: "done" });
    terminal("n-failed", "failed", 31, { parentAttempt: "back" });
    // Written before receipts named their attempt: the Feed knows it by its time.
    terminal("n-old", "updated", 12, { parentAttempt: undefined });
    assert.equal(all().total, 9);
    // A failed one whose attempt has no record stays: nothing else says it happened.
    terminal("n-alone", "failed", 140, { parentAttempt: "gone" });
    assert.equal(row("terminal:n-alone")!.outcome, "failed");
    drop(".dodd/upgrades/n-alone.json");
  });

  await check("two attempts in one second are two rows; receipts of an older form are read", () => {
    attempt("twin-a", ["updated"], 200, {}, 100);
    attempt("twin-b", ["failed"], 200, {}, 600);
    // No attempt id and no start time: each file is its own attempt.
    put(".dodd/updates/history/old.json", { source: "updater", state: "updated", at: time(5), what: ["core 0.0.1 -> 0.1.0"] });
    // Two steps in the same millisecond: the file's number says which was last.
    for (const [n, state] of [[2, "preparing"], [10, "updated"]] as const) put(`.dodd/updates/history/fast-1-${n}.json`, { source: "updater", attempt: "fast", state, at: time(210), what: ["core 0.1.0 -> 0.2.0"] });
    assert.deepEqual(brief(all()).filter((r) => /twin|fast|00:05/.test(r)), ["dashboard:fast=updated", "dashboard:twin-b=failed", "dashboard:twin-a=updated", `dashboard:${time(5)}=updated`]);
  });

  await check("the clock set back between two steps: the step's number says which was last", () => {
    for (const [name, second, last, back] of [["clock-u", 600, "updated", 10], ["clock-f", 620, "failed", 10], ["clock-40", 640, "updated", 40 * 86_400]] as const) {
      for (const [n, state, when] of [[1, "upgrading", second], [2, last, second - back]] as const) {
        put(`.dodd/updates/history/${name}-1-${n}.json`, { source: "updater", attempt: name, state, at: time(when), what: ["core 0.1.0 -> 0.2.0"] });
      }
      assert.deepEqual([row(`dashboard:${name}`)!.outcome, row(`dashboard:${name}`)!.at], [last, time(second - back)], name);
    }
  });

  await check("as many updates as the Feed shows installed releases", async () => {
    const feed = await loadFeed({ type: ["release"], limit: 500 });
    const updated = all().rows.filter((r) => r.outcome === "updated");
    assert.equal(updated.length, feed.rows.length);
    assert.deepEqual(updated.map((r) => r.at), feed.rows.map((r) => r.at));
    // The one exception: the Feed has no row for a pack whose folder has a space in its name.
    put(".dodd/updates/history/space-1-1.json", { source: "updater", attempt: "space", state: "updated", at: time(700), what: ["my pack 1.0.0 -> 1.1.0"] });
    assert.deepEqual([all().rows.filter((r) => r.outcome === "updated").length, (await loadFeed({ type: ["release"], limit: 500 })).rows.length], [updated.length + 1, feed.rows.length]);
    drop(".dodd/updates/history/space-1-1.json");
  });

  await check("a torn receipt and a strange one are named, the others stay, and it shows again once repaired", () => {
    const before = all().total;
    put(".dodd/updates/history/torn-1-1.json", '{"source":"updater",');
    put(".dodd/upgrades/torn.json", "");
    put(".dodd/upgrades/list.json", []);
    // Other JSON in the folder is not a receipt and is no fault.
    put(".dodd/upgrades/notes.json", { note: "checked by hand" });
    assert.deepEqual([all().total, all().unread], [before, [
      { source: "updates", reason: "The record of an update from the dashboard can't be read." },
      { source: "upgrades", reason: "The record of an update from the terminal can't be read." },
    ]]);
    for (const f of ["updates/history/torn-1-1", "upgrades/torn", "upgrades/list", "upgrades/notes"]) drop(`.dodd/${f}.json`);
    put(".dodd/updates/history/new-1-1.json", { source: "updater", attempt: "new", state: "paused", at: time(300) });
    put(".dodd/upgrades/when.json", { source: "cli", state: "updated", at: "soon" });
    assert.deepEqual([all().total, all().unread.map((u) => u.reason)], [before, ["The record of an update from the dashboard has a state this version doesn't know.", "The record of an update from the terminal can't be read."]]);
    drop(".dodd/updates/history/new-1-1.json");
    drop(".dodd/upgrades/when.json");
    assert.deepEqual([all().total, all().unread], [before, []]);
  });

  await check("the updater's status file is the last step of its attempt, so the alert and the list say the same", () => {
    const before = all().total;
    const status = (body: object) => put(".dodd/updates/status.json", { schema: 1, source: "updater", what: ["core 0.1.0 -> 0.2.0"], ...body });
    status({ attempt: "done", startedAt: time(10), state: "failed", at: time(16), error: "something new" });
    assert.deepEqual([row("dashboard:done")!.outcome, all().total], ["failed", before], "one row");
    // Its first receipt is not there yet, or could not be written.
    const [now, soon] = [new Date(Date.now() - 60_000).toISOString(), new Date().toISOString()];
    status({ attempt: "fresh", startedAt: soon, state: "preparing", at: soon });
    assert.deepEqual([row("dashboard:fresh")!.outcome, all().total], ["running", before + 1]);
    // One updater runs at a time, so an older one that never ended was stopped.
    put(".dodd/updates/history/lost-1-1.json", { source: "updater", attempt: "lost", state: "upgrading", at: now, what: ["core 0.1.0 -> 0.2.0"] });
    assert.deepEqual([row("dashboard:fresh")!.outcome, row("dashboard:lost")!.outcome], ["running", "stopped"]);
    // A later attempt that had nothing to install has no row, and ends the older one all the same.
    status({ attempt: "nothing", state: "up-to-date", at: soon });
    assert.deepEqual([row("dashboard:nothing"), row("dashboard:lost")!.outcome], [undefined, "stopped"]);
    put(".dodd/updates/status.json", "{");
    assert.equal(row("dashboard:lost")!.outcome, "unknown", "nobody can say");
    drop(".dodd/updates/history/lost-1-1.json");
    for (const damaged of [{ state: 5 }, { state: "failed", at: "soon" }, { state: "failed", at: soon, what: "core" }]) {
      put(".dodd/updates/status.json", damaged);
      assert.equal(all().total, before, "no row of its own; the page names the file");
    }
    drop(".dodd/updates/status.json");
    const cli = { schema: 1, source: "cli", parentAttempt: null, before: [], after: [] };
    put(".dodd/updates/cli-status.json", { ...cli, state: "failed", at: time(111), log: at(".dodd/upgrades/t-broke.log") });
    assert.equal(all().total, before, "its receipt is there");
    put(".dodd/updates/cli-status.json", { ...cli, state: "failed", at: time(900), log: at(".dodd/upgrades/t-lost.log") });
    assert.deepEqual([row("terminal:t-lost")!.outcome, all().total], ["failed", before + 1]);
    drop(".dodd/updates/cli-status.json");
  });

  await check("an updater that could not be started keeps its row when its message is cleared", () => {
    const before = all().total;
    recordNotStarted("1700000000000-42", "a made-up reason");
    assert.deepEqual([row("dashboard:1700000000000-42")!.outcome, all().total], ["failed", before + 1]);
    drop(".dodd/updates/status.json");
    const kept = row("dashboard:1700000000000-42")!;
    assert.deepEqual([kept.outcome, kept.kind, all().total], ["failed", "either", before + 1]);
    assert.doesNotMatch(kept.reason!, /made-up/, "a fixed sentence");
    drop(".dodd/updates/history/1700000000000-42-1.json");
  });

  const CHECK = ".dodd/cache/updates/release-check.json";
  const checked = (repos: object[]) => put(CHECK, { checkedAt: time(400), repos });
  await check("the release check: when, and whether every repository answered; damage is named", () => {
    checked([{ fetchError: null }, {}]);
    assert.deepEqual(all().lastCheck, { at: time(400), ok: true });
    checked([{ fetchError: null }, { fetchError: "offline" }]);
    assert.deepEqual(all().lastCheck, { at: time(400), ok: false });
    for (const bad of ["{", "null", '{"checkedAt":"soon","repos":[]}', `{"checkedAt":"${time(1)}"}`]) {
      put(CHECK, bad);
      assert.deepEqual([all().lastCheck, all().unread], [null, [{ source: "release-check", reason: "The record of the last release check can't be read." }]], bad);
    }
    checked([]);
    assert.deepEqual([all().lastCheck, all().unread], [{ at: time(400), ok: true }, []]);
  });

  await check("a file in place of a folder is named, also of one above it; missing is only missing", () => {
    const good = all().total;
    for (const [rel, sources] of [
      [".dodd/updates/history", ["updates"]], [".dodd/updates", ["updates"]], [".dodd/upgrades", ["upgrades"]],
      [".dodd/cache/updates", ["release-check"]], [".dodd/cache", ["release-check"]],
    ] as const) {
      fs.renameSync(at(rel), at(`${rel}.aside`));
      assert.deepEqual(all().unread, [], `${rel} missing`);
      put(rel, "not a folder");
      assert.deepEqual(all().unread.map((u) => u.source), sources, rel);
      assert.ok(all().rows.length > 0, `${rel}: the other sources stay`);
      drop(rel);
      fs.renameSync(at(`${rel}.aside`), at(rel));
      assert.deepEqual([all().total, all().unread, all().lastCheck?.ok], [good, [], true], `${rel} again`);
    }
  });

  await check("not allowed, a file and each folder: named, and read again afterwards", () => {
    const good = all();
    const preload = pathToFileURL(path.join(path.dirname(SELF), "..", "..", "..", "ops", "scripts", "lib", "fault-preload.mjs")).href;
    const faults = (list: object[]) => {
      const r = spawnSync(process.execPath, [...process.execArgv, "--import", preload, SELF, "--child"], {
        encoding: "utf8", env: { ...process.env, DODD_FAULTS: JSON.stringify(list.map((f) => ({ code: "EACCES", times: 99, ...f }))) },
      });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout) as UpdateHistory;
    };
    for (const [op, match, reason] of [
      ["readdirSync", "updates/history", "The records of the updates from the dashboard can't be read."],
      ["readdirSync", ".dodd/upgrades", "The records of the updates from the terminal can't be read."],
      ["readFileSync", "history/done-1-5.json", "The record of an update from the dashboard can't be read."],
      ["readFileSync", "upgrades/t-done.json", "The record of an update from the terminal can't be read."],
      ["readFileSync", "release-check.json", "The record of the last release check can't be read."],
    ] as const) {
      const got = faults([{ op, match }]);
      assert.deepEqual(got.unread.map((u) => u.reason), [reason], match);
      assert.ok(got.rows.length > 0 && !JSON.stringify(got.unread).includes("dodd-history-"), match);
    }
    assert.equal(faults([{ op: "readFileSync", match: "history/done-1-5.json" }]).rows.find((r) => r.id === "dashboard:done")!.outcome, "stopped", "without its last receipt an attempt is never updated");
    assert.deepEqual(all(), good);
  });

  console.log(`[update-history selftest] ${passed} checks passed`);
}

main().then(
  () => { if (!CHILD) fs.rmSync(workspace, { recursive: true, force: true }); },
  (e) => { console.error(e); process.exitCode = 1; },
);
