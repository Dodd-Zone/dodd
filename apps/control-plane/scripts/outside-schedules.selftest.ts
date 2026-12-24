// @selftest react-server
// Self-test: the schedules of Claude Code, Codex and T3 Code (lib/outside-schedules.ts and lib/data/outside-schedules.ts)
// over made-up agent homes.
//   - per tool: no folder, an empty store, two schedules of which one is switched off, a damaged store, a form that is
//     not known, and a store that may not be read; the good files stay, and a repaired one counts on the next read;
//   - the stores are unchanged afterwards (bytes and time); only a title and a prompt's first line leave, and no path;
//   - the words and the next run of daily, weekly, every N minutes and a zone of its own, across a clock change.
// Run: node --conditions=react-server --import tsx scripts/outside-schedules.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openDb } from "@dodd/core-lib";

const child = process.env.OUTSIDE_CHILD;
const root = child ?? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-outside-")));
const at = (...parts: string[]) => path.join(root, ...parts);
// Every place the readers look, on each platform, is inside the made-up root.
Object.assign(process.env, {
  TZ: "Europe/London", DODD_HOME: at("ws"), HOME: at("home"), USERPROFILE: at("home"), APPDATA: at("appdata"),
  LOCALAPPDATA: at("local"), XDG_CONFIG_HOME: at("appdata"), CLAUDE_CONFIG_DIR: at("claude"), CODEX_HOME: at("codex"), T3CODE_HOME: at("t3"),
  // Where the copies of the databases are made, so that one left behind would be seen.
  TMPDIR: at("tmp"), TEMP: at("tmp"), TMP: at("tmp"),
});
delete process.env.DODD_SESSION_SOURCE;
const desktop = process.platform === "darwin" ? at("home", "Library", "Application Support", "Claude") : at("appdata", "Claude");
const sessions = path.join(desktop, "claude-code-sessions");

const NOW = new Date("2027-03-27T12:00:00Z");
const read = async (maxCopy?: number) => Object.fromEntries((await (await import("../lib/data/outside-schedules")).loadOutsideSchedules(NOW, maxCopy)).tools.map((t) => [t.tool, t]));

function write(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function database(file: string, sql: string, rows: unknown[][] = [], insert = "") {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const old of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(old, { force: true });
  const db = openDb({ dbPath: file });
  db.exec(sql);
  for (const row of rows) db.prepare(insert).run(...row);
  db.close();
}

const claudeFile = (org = "org-1") => path.join(sessions, "account-1", org, "scheduled-tasks.json");
const claudeStore = (entries: unknown[], org?: string) => write(claudeFile(org), JSON.stringify({ scheduledTasks: entries, recordedSkips: {} }));
const skill = (id: string) => at("claude", "scheduled-tasks", id, "SKILL.md");
const toml = (id: string) => at("codex", "automations", id, "automation.toml");
const automation = (id: string, over: Record<string, string> = {}) =>
  Object.entries({ version: "1", id: `"${id}"`, kind: '"cron"', name: `"Codex ${id}"`, prompt: '"Check the queue.\\nSecond line stays."', status: '"ACTIVE"', rrule: '"FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=5"', cwds: '["/not-shown/repo"]', ...over })
    .map(([k, v]) => `${k} = ${v}`).join("\n");
const codexDb = at("codex", "sqlite", "codex.db");
const CODEX_TABLE = "CREATE TABLE automations (id TEXT PRIMARY KEY, name TEXT, prompt TEXT, status TEXT, rrule TEXT, next_run_at INTEGER, account_id TEXT, legacy_automation_id TEXT)";
const codexStore = (rows: unknown[][] = []) => database(codexDb, CODEX_TABLE, rows, "INSERT INTO automations VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
const t3Db = at("t3", "userdata", "statev2.sqlite");
const T3_TABLE = "CREATE TABLE scheduled_tasks (task_id TEXT PRIMARY KEY, title TEXT, prompt TEXT, enabled INTEGER, schedule_json TEXT, next_run_at TEXT, webhook_secret TEXT)";
const t3Store = (rows: unknown[][] = []) => database(t3Db, T3_TABLE, rows, "INSERT INTO scheduled_tasks VALUES (?, ?, ?, ?, ?, ?, 'never-read')");

function fill() {
  claudeStore([
    { id: "morning-brief", enabled: true, cronExpression: "0 7 * * *", filePath: "/not-shown/claude/x", createdAt: 1 },
    { id: "weekly-tidy", displayName: "Weekly tidy", enabled: false, cronExpression: "30 9 * * 1-5", createdAt: 2 },
  ]);
  write(skill("morning-brief"), "---\nname: Morning brief\ndescription: made up\n---\n\nSummarize the night.\nThen stop.\n");
  write(toml("nightly"), automation("nightly"));
  write(toml("paused"), automation("paused", { status: '"PAUSED"', rrule: '"FREQ=MINUTELY;INTERVAL=30"', prompt: '"""\nLook around.\nMore."""' }));
  codexStore([["nightly", "old name", "old", "ACTIVE", "FREQ=DAILY", Date.parse("2027-03-29T08:05:00Z"), null, null]]);
  t3Store([
    ["a", "Dependency check", "Update the dependencies.\nThen test.", 1, JSON.stringify({ type: "fixed_time", timeOfDay: "02:00", weekdays: [1] }), "2027-03-29T01:00:00.000Z"],
    ["b", "Watch tests", "Rerun.", 0, JSON.stringify({ type: "interval", everyMs: 900_000 }), null],
  ]);
}

if (child) {
  // The faults are set for this process: read, and hand back what was answered.
  void read().then((tools) => process.stdout.write(JSON.stringify(tools)));
} else {
  after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  fs.mkdirSync(at("ws", ".dodd"), { recursive: true });
  fs.mkdirSync(at("tmp"));

  test("no folder is no schedule", async () => {
    const tools = await read();
    for (const t of Object.values(tools)) assert.deepEqual([t.state, t.reason, t.schedules], ["none", null, []], t.tool);
  });

  test("an empty store is no schedule", async () => {
    claudeStore([]);
    codexStore();
    fs.mkdirSync(at("codex", "automations"), { recursive: true });
    t3Store();
    for (const t of Object.values(await read())) assert.deepEqual([t.state, t.schedules], ["none", []], t.tool);
  });

  test("two schedules of each tool, one switched off; the stores stay as they were", async () => {
    fill();
    const stores = [claudeFile(), skill("morning-brief"), toml("nightly"), toml("paused"), codexDb, t3Db];
    const stamp = () => stores.map((f) => [fs.readFileSync(f, "base64"), fs.statSync(f).mtimeMs]);
    const before = stamp();
    const tools = await read();
    assert.deepEqual(stamp(), before, "nothing is written");
    const row = (s: { id: string; title: string; firstLine: string | null; words: string; on: boolean; nextRun: string | null; cron: string | null }) =>
      [s.id, s.title, s.firstLine, s.words, s.cron, s.on, s.nextRun];
    assert.deepEqual(tools["claude-code"]!.schedules.map(row), [
      ["claude-code:morning-brief", "Morning brief", "Summarize the night.", "Daily at 07:00", "0 7 * * *", true, "2027-03-28T06:00:00.000Z"],
      ["claude-code:weekly-tidy", "Weekly tidy", null, "Weekdays at 09:30", "30 9 * * 1-5", false, null],
    ]);
    assert.deepEqual(tools.codex!.schedules.map(row), [
      ["codex:nightly", "Codex nightly", "Check the queue.", "Mondays at 09:05", null, true, "2027-03-29T08:05:00.000Z"],
      ["codex:paused", "Codex paused", "Look around.", "Every 30 minutes", null, false, null],
    ]);
    assert.deepEqual(tools.t3!.schedules.map(row), [
      ["t3:a", "Dependency check", "Update the dependencies.", "Mondays at 02:00", null, true, "2027-03-29T01:00:00.000Z"],
      ["t3:b", "Watch tests", "Rerun.", "Every 15 minutes", null, false, null],
    ]);
    for (const t of Object.values(tools)) assert.deepEqual([t.state, t.reason, t.schedules[0]!.zone], ["ok", null, null], t.tool);
    assert.equal(tools.t3!.schedules[0]!.editIn, "Edit in T3 Code");
    const all = JSON.stringify(tools);
    for (const secret of ["not-shown", "account-1", "never-read", "Then stop", "Second line", path.basename(root)]) assert.ok(!all.includes(secret), secret);
  });

  test("an account's automation of Codex comes from the database; a deleted one is none", async () => {
    codexStore([
      ["cloud", "From the account", "Ask.", "ACTIVE", "FREQ=HOURLY;INTERVAL=2", 1_806_000_000_000, "acc", "nightly"],
      ["gone", "Deleted", "x", "DELETED", "FREQ=DAILY", null, "acc", null],
    ]);
    const { codex } = await read();
    assert.deepEqual(codex!.schedules.map((s) => [s.id, s.words]), [["codex:paused", "Every 30 minutes"], ["codex:cloud", "Every 2 hours"]]);
    fill();
  });

  test("a damaged store or an unknown form is named, never none, and the good ones stay", async () => {
    write(claudeFile("org-2"), "{ half");
    write(toml("broken"), "not toml {{{");
    write(toml("newer"), automation("newer", { version: "2" }));
    fs.writeFileSync(codexDb, "this is no database, only words that are long enough to be refused as a header");
    fs.writeFileSync(t3Db, "nor is this one, although it stands where the tasks of T3 Code would be kept");
    let tools = await read();
    assert.deepEqual(Object.values(tools).map((t) => [t.tool, t.state, t.schedules.length]), [["claude-code", "unreadable", 2], ["codex", "unreadable", 2], ["t3", "unreadable", 0]]);
    assert.match(tools["claude-code"]!.reason!, /damaged/);
    assert.match(tools.codex!.reason!, /database of Codex can't be read: the file is damaged\..*of Codex aren't in a form/);
    for (const t of Object.values(tools)) assert.ok(!t.reason!.includes(path.basename(root)), "no path");

    // Newer forms of each store.
    write(claudeFile("org-2"), JSON.stringify({ version: 2, tasks: [] }));
    database(codexDb, "CREATE TABLE schedules (id TEXT)");
    database(t3Db, T3_TABLE, [["c", "New kind", "p", 1, JSON.stringify({ type: "lunar", phase: 1 }), null]], "INSERT INTO scheduled_tasks VALUES (?, ?, ?, ?, ?, ?, '')");
    tools = await read();
    assert.deepEqual(Object.values(tools).map((t) => [t.state, t.schedules.length]), [["unreadable", 2], ["unreadable", 2], ["unreadable", 0]]);
    claudeStore([{ id: "../../escape", enabled: true }, { id: "no-switch" }], "org-2");
    assert.deepEqual([(await read())["claude-code"]!.state], ["unreadable"]);

    // Fine again: the next read shows it.
    fs.rmSync(path.join(sessions, "account-1", "org-2"), { recursive: true });
    fs.rmSync(at("codex", "automations", "broken"), { recursive: true });
    fs.rmSync(at("codex", "automations", "newer"), { recursive: true });
    fill();
    for (const t of Object.values(await read())) assert.deepEqual([t.state, t.schedules.length], ["ok", 2], t.tool);
  });

  test("a file in place of a folder that is listed is damage, not an empty tool", async () => {
    for (const [tool, folder, left] of [["claude-code", sessions, 0], ["codex", at("codex", "automations"), 1]] as const) {
      fs.rmSync(folder, { recursive: true });
      fs.writeFileSync(folder, "");
      const t = (await read())[tool]!;
      assert.deepEqual([t.state, t.schedules.length, /can't be read: a file stands where a folder should be\./.test(t.reason!)], ["unreadable", left, true], tool);
      fs.rmSync(folder);
      fill();
      assert.equal((await read())[tool]!.state, "ok", tool);
    }
  });

  // A database's folder, bytes included: nothing of a tool's is written or made. (A -shm is a reader's own notebook:
  // the read-only connection of a large open database marks its place there.)
  const listing = (db: string) => fs.readdirSync(path.dirname(db)).sort().map((name) => {
    const file = path.join(path.dirname(db), name);
    const shm = name.endsWith("-shm");
    return [name, shm ? 0 : fs.statSync(file).mtimeMs, shm ? "" : fs.readFileSync(file).toString("base64")];
  });
  const copies = () => fs.readdirSync(at("tmp")).filter((name) => name.startsWith("dodd-store-"));
  const STORES = [
    ["codex", codexDb, "Codex", "INSERT INTO automations VALUES (?, ?, ?, 'ACTIVE', 'FREQ=DAILY', NULL, 'acc', NULL)"],
    ["t3", t3Db, "T3 Code", `INSERT INTO scheduled_tasks VALUES (?, ?, ?, 1, '{"type":"webhook"}', NULL, '')`],
  ] as const;

  /** The states a tool can leave its database in, each made from a real one; `check` reads after each. */
  async function leftBehind(db: string, insert: string, check: (how: string, titles: (tool: "codex" | "t3") => Promise<unknown>) => Promise<void>) {
    const leave = (files: Record<string, Buffer>) => {
      for (const end of ["", "-wal", "-shm", "-journal"]) fs.rmSync(db + end, { force: true });
      for (const [end, bytes] of Object.entries(files)) fs.writeFileSync(db + end, bytes);
    };
    const none = async () => {};
    fill();
    await check("closed", none);
    // Open in the app, with rows that only the -wal holds.
    const app = openDb({ dbPath: db });
    app.prepare(insert).run("late", "Late", "p");
    await check("open", none);
    const [main, wal, shm] = ["", "-wal", "-shm"].map((end) => fs.readFileSync(db + end));
    app.close();
    leave({ "": main!, "-wal": wal!, "-shm": shm! });
    await check("crashed, both left", none);
    leave({ "": main!, "-wal": wal! });
    await check("crashed, no -shm", none);
    leave({ "": main!, "-wal": Buffer.alloc(0) });
    await check("empty -wal", none);
    // A hot journal: an unfinished write already reached the database, and only the journal undoes it.
    fill();
    const writer = openDb({ dbPath: db });
    writer.pragma("journal_mode = DELETE");
    writer.pragma("cache_size = 1");
    writer.exec("BEGIN");
    for (let n = 0; n < 50; n++) writer.prepare(insert).run(`u${n}`, "Uncommitted", "x".repeat(2000));
    const [half, journal] = ["", "-journal"].map((end) => fs.readFileSync(db + end));
    writer.exec("ROLLBACK");
    writer.close();
    assert.ok(half!.includes("Uncommitted"), "the unfinished rows are in the file itself");
    leave({ "": half!, "-journal": journal! });
    await check("hot journal", none);
    fill();
  }

  test("a database is read from a copy, however it was left; nothing appears or changes, and no copy stays", async () => {
    for (const [tool, db, , insert] of STORES) {
      await leftBehind(db, insert, async (how) => {
        const before = listing(db);
        const answered = (await read())[tool]!;
        assert.deepEqual(listing(db), before, `${tool} ${how}`);
        assert.deepEqual(copies(), [], `${tool} ${how}`);
        assert.deepEqual([answered.state, answered.reason], ["ok", null], `${tool} ${how}`);
        const titles = answered.schedules.map((s) => s.title);
        // What the -wal holds is read; what only a journal can undo is not.
        assert.equal(titles.includes("Late"), how === "open" || how.startsWith("crashed"), `${tool} ${how}: ${titles}`);
        assert.ok(!titles.includes("Uncommitted"), `${tool} ${how}`);
      });
    }
  });

  test("a database too large to copy is read where it lies only as far as that makes no file", async () => {
    for (const [tool, db, name, insert] of STORES) {
      await leftBehind(db, insert, async (how) => {
        const before = listing(db);
        const answered = (await read(1))[tool]!;
        assert.deepEqual(listing(db), before, `${tool} ${how}`);
        assert.deepEqual(copies(), [], `${tool} ${how}`);
        const closed = how === "crashed, no -shm" || how === "hot journal";
        assert.deepEqual([answered.state, answered.reason], closed ? ["unreadable", `${name} wasn't closed properly; start it once.`] : ["ok", null], `${tool} ${how}`);
        if (!closed) assert.equal(answered.schedules.some((s) => s.title === "Late"), how === "open" || how === "crashed, both left", `${tool} ${how}`);
      });
    }
  });

  test("a database written while it is read is read again, and named when it never stands still", async () => {
    const written = "The database of T3 Code is being written right now; try again.";
    const write3 = (n: number) => {
      const app = openDb({ dbPath: t3Db });
      app.prepare(STORES[1][3]).run(`w${n}`, `Written ${n}`, "p");
      app.close();
    };
    const copy = fsp.copyFile;
    const open = fs.openSync;
    try {
      for (const [times, state, reason] of [[1, "ok", null], [99, "unreadable", written]] as const) {
        // The copied case: a write lands between the two looks, at the copy.
        fill();
        let copied = 0;
        fsp.copyFile = async (from, to, mode) => {
          await copy(from, to, mode);
          if (String(from) === t3Db && ++copied <= times) write3(copied);
        };
        let t3 = (await read()).t3!;
        fsp.copyFile = copy;
        assert.deepEqual([t3.state, t3.reason, copied], [state, reason, times === 1 ? 2 : 3], "copied");
        assert.equal(t3.schedules.some((s) => s.title === "Written 1"), times === 1);
        assert.deepEqual(copies(), []);
        // The large, closed case: the write lands before the second look at the file.
        fill();
        let looked = 0;
        fs.openSync = ((file: fs.PathLike, ...rest: [fs.OpenMode]) => {
          if (String(file) === t3Db && ++looked % 2 === 0 && looked / 2 <= times) write3(looked);
          return open(file, ...rest);
        }) as typeof fs.openSync;
        t3 = (await read(1)).t3!;
        fs.openSync = open;
        assert.deepEqual([t3.state, t3.reason, looked], [state, reason, times === 1 ? 4 : 6], "in place");
      }
      // A copy that fails leaves no copy behind.
      fill();
      fsp.copyFile = async () => {
        throw Object.assign(new Error("full"), { code: "ENOSPC" });
      };
      assert.equal((await read()).t3!.reason, "The scheduled tasks of T3 Code can't be read: the disk is full.");
      assert.deepEqual(copies(), []);
    } finally {
      fsp.copyFile = copy;
      fs.openSync = open;
      fill();
    }
    // Without a temporary folder there is no copy, and that is not "no schedules".
    fs.renameSync(at("tmp"), at("tmp-away"));
    try {
      const { t3, codex } = await read();
      assert.deepEqual([t3!.state, t3!.reason], ["unreadable", "The temporary folder can't be used, so the database of T3 Code can't be read."]);
      assert.deepEqual([codex!.state, codex!.reason], ["unreadable", "The temporary folder can't be used, so the database of Codex can't be read."]);
    } finally {
      fs.renameSync(at("tmp-away"), at("tmp"));
    }
    assert.equal((await read()).t3!.state, "ok");
  });

  test("a one-time schedule goes by its time, also with a rule beside it", async () => {
    claudeStore([{ id: "both", enabled: true, fireAt: "2027-04-01T09:30:00Z", cronExpression: "0 7 * * *" }], "org-2");
    const both = (await read())["claude-code"]!.schedules.find((s) => s.id === "claude-code:both")!;
    assert.deepEqual([both.words, both.cron, both.nextRun], ["Once on 2027-04-01 at 10:30", null, "2027-04-01T09:30:00.000Z"]);
    fs.rmSync(path.join(sessions, "account-1", "org-2"), { recursive: true });
  });

  test("a damaged automation file of almost the largest size doesn't hold up the dashboard", async () => {
    const size = 900 * 1024;
    const damaged = { escaped: `prompt = "${'\\"'.repeat(size / 2)}`, quotes: `prompt = ${`'"`.repeat(size / 2)}`, lines: 'prompt = "never closed\n'.repeat(size / 24) };
    for (const [id, body] of Object.entries(damaged)) {
      write(toml(id), body);
      const from = performance.now();
      const { codex } = await read();
      const took = performance.now() - from;
      assert.equal(codex!.state, "unreadable", id);
      assert.ok(took < 3000, `${id}: ${Math.round(took)} ms`);
      fs.rmSync(path.dirname(toml(id)), { recursive: true });
    }
    // What comes after a quote without an end still can't reach Object.prototype.
    write(toml("open"), `${automation("open")}\n'open "\\u005f_proto__".polluted = 1`);
    assert.equal((await read()).codex!.reason, "A schedule of Codex isn't in a form Dodd knows.");
    fs.rmSync(path.dirname(toml("open")), { recursive: true });
  });

  test("a file in place of a folder above a store is damage; a folder name that can't be taken is named", async () => {
    for (const [tool, folder] of [
      ["t3", path.dirname(t3Db)], ["t3", at("t3")], ["codex", path.dirname(codexDb)], ["claude-code", desktop], ["claude-code", at("claude", "scheduled-tasks")],
    ] as const) {
      fs.rmSync(folder, { recursive: true });
      fs.writeFileSync(folder, "");
      const t = (await read())[tool]!;
      assert.equal(t.state, "unreadable", path.basename(folder));
      assert.ok(!t.reason!.includes(path.basename(root)), "no path");
      fs.rmSync(folder);
      fill();
    }
    // A line separator is allowed in a folder's name by the file system, and not in an id.
    const odd = path.dirname(toml("two\u2028lines"));
    write(path.join(odd, "automation.toml"), automation("x"));
    const { codex } = await read();
    assert.deepEqual([codex!.state, codex!.reason, codex!.schedules.length], ["unreadable", "A schedule of Codex isn't in a form Dodd knows.", 2]);
    fs.rmSync(odd, { recursive: true });
    write(toml("daily (copy)"), automation("daily (copy)"));
    assert.ok((await read()).codex!.schedules.some((s) => s.id === "codex:daily (copy)"));
    fs.rmSync(path.dirname(toml("daily (copy)")), { recursive: true });
  });

  test("a link that leads nowhere is not an empty tool, and not a missing mark", async () => {
    const dead = (target: string) => {
      fs.rmSync(target, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.symlinkSync(at("nowhere"), target, "junction");
    };
    // A tool's home, a folder inside it, a store and a folder above the Claude app's data.
    for (const [tool, target] of [["codex", at("codex")], ["codex", at("codex", "automations")], ["t3", path.dirname(t3Db)], ["t3", t3Db], ["claude-code", desktop], ["claude-code", sessions]] as const) {
      dead(target);
      const t = (await read())[tool]!;
      assert.deepEqual([t.state, /a link that leads nowhere/.test(t.reason ?? "")], ["unreadable", true], `${tool} ${path.basename(target)}: ${t.reason}`);
      fs.rmSync(target, { recursive: true, force: true });
      fill();
      assert.equal((await read())[tool]!.state, "ok", tool);
    }
    // The settings file and the staging mark: it can't be told, so nothing is read.
    for (const mark of [at("ws", "dodd.config.yaml"), at("ws", ".dodd", "staging.json")]) {
      dead(mark);
      for (const t of Object.values(await read())) assert.deepEqual([t.state, t.schedules.length], ["unreadable", 0], path.basename(mark));
      fs.rmSync(mark, { recursive: true, force: true });
    }
  });

  test("one odd value costs its own row and is counted", async () => {
    claudeStore([{ id: "far", enabled: true, fireAt: 1e20 }, { id: "range", enabled: true, cronExpression: "99 25 * * *" }, { id: "good", enabled: true }], "org-2");
    t3Store([
      ["a", "Good", "p", 1, '{"type":"webhook"}', null],
      ["b", "Endless", "p", 1, '{"type":"interval","everyMs":1e400}', null],
      ["c", "No such hour", "p", 1, '{"type":"fixed_time","timeOfDay":"99:99"}', null],
      ["d", "Whole number too large", "p", 1, '{"type":"webhook"}', 9223372036854775807n],
      ["e", "Prompt", Buffer.from("x"), 1, '{"type":"webhook"}', null],
    ]);
    codexStore([["null-status", "n", "p", null, "FREQ=DAILY", null, "acc", null]]);
    write(toml("table-only"), `${automation("table-only").replace('status = "ACTIVE"\n', "")}\n[other]\nstatus = "ACTIVE"`);
    write(toml("half-prompt"), automation("half-prompt", { prompt: '"never closed' }));
    let tools = await read();
    assert.deepEqual([tools["claude-code"]!.schedules.length, tools["claude-code"]!.reason], [3, "2 schedules of Claude Code aren't in a form Dodd knows."]);
    assert.deepEqual([tools.t3!.schedules.map((s) => [s.id, s.firstLine, s.nextRun]), tools.t3!.reason],
      [[["t3:a", "p", null], ["t3:e", null, null], ["t3:d", "p", null]], "A prompt of T3 Code can't be read. 2 schedules of T3 Code aren't in a form Dodd knows."]);
    assert.deepEqual(tools.codex!.schedules.map((s) => [s.id, s.firstLine]), [["codex:half-prompt", null], ["codex:nightly", "Check the queue."], ["codex:paused", "Look around."]]);
    assert.equal(tools.codex!.reason, "A prompt of Codex can't be read. 2 schedules of Codex aren't in a form Dodd knows.");

    // A key that would reach Object.prototype through codex-toml's reader: the file isn't parsed.
    for (const id of ["table-only", "half-prompt"]) fs.rmSync(path.dirname(toml(id)), { recursive: true });
    const keys = ['x = { __proto__.polluted = 1 }', 'x = { "\\u005f_proto__" . polluted = 1 }', "a.constructor.prototype.polluted = 1", "'prototype' = 1"];
    keys.forEach((key, n) => write(toml(`key-${n}`), `${automation(`key-${n}`)}\n${key}`));
    write(toml("words"), automation("words", { prompt: '"Fix the constructor and the __proto__ of it."' }));
    codexStore();
    tools = await read();
    assert.equal((Object.prototype as { polluted?: unknown }).polluted, undefined);
    assert.equal(tools.codex!.reason, "4 schedules of Codex aren't in a form Dodd knows.");
    assert.equal(tools.codex!.schedules.find((s) => s.id === "codex:words")!.firstLine, "Fix the constructor and the __proto__ of it.");
    for (const id of ["key-0", "key-1", "key-2", "key-3", "words"]) fs.rmSync(path.dirname(toml(id)), { recursive: true });

    claudeStore([{ id: "big", enabled: true, displayName: "x".repeat(1024 * 1024) }], "org-2");
    tools = await read();
    assert.deepEqual([tools["claude-code"]!.schedules.length, tools["claude-code"]!.reason], [2, "A file of Claude Code's schedules is too large to read."]);
    fs.rmSync(path.join(sessions, "account-1", "org-2"), { recursive: true });
    fill();
  });

  test("only the first line leaves, whatever ends it", async () => {
    claudeStore([{ id: "breaks", enabled: true, displayName: "Title\rKEPT-BACK" }], "org-2");
    write(skill("breaks"), "---\ndescription: d\n---\nFirst\u2029KEPT-BACK");
    write(toml("over-lines"), automation("over-lines", { prompt: '"""\nFirst\\nKEPT-BACK\\u2028KEPT-BACK \\\n   still first"""', name: '"Name\\u0085KEPT-BACK"' }));
    write(toml("literal"), automation("literal", { prompt: "'''\nFirst\rKEPT-BACK'''" }));
    t3Store([["a", "T\u2028KEPT-BACK", "First\u0085KEPT-BACK", 1, '{"type":"webhook"}', null]]);
    const tools = await read();
    assert.ok(!JSON.stringify(tools).includes("KEPT-BACK"), JSON.stringify(tools));
    assert.deepEqual(["claude-code:breaks", "codex:over-lines", "codex:literal", "t3:a"].map((id) => {
      const s = Object.values(tools).flatMap((t) => t.schedules).find((row) => row.id === id)!;
      return [s.title, s.firstLine];
    }), [["Title", "First"], ["Name", "First"], ["Codex literal", "First"], ["T", "First"]]);
    for (const dir of [path.join(sessions, "account-1", "org-2"), path.dirname(skill("breaks")), path.dirname(toml("over-lines")), path.dirname(toml("literal"))]) fs.rmSync(dir, { recursive: true });
    fill();
  });

  test("a file or folder that may not be read is named", async () => {
    const preload = pathToFileURL(fileURLToPath(new URL("../../../ops/scripts/lib/fault-preload.mjs", import.meta.url))).href;
    const answers = (faults: { op: string; match: string }[]) => {
      const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, fileURLToPath(import.meta.url)], {
        encoding: "utf8", env: { ...process.env, OUTSIDE_CHILD: root, DODD_FAULTS: JSON.stringify(faults.map((f) => ({ ...f, code: "EACCES", times: 9 }))) },
      });
      assert.equal(run.status, 0, run.stderr);
      return Object.values(JSON.parse(run.stdout) as Awaited<ReturnType<typeof read>>);
    };
    const refused = (faults: { op: string; match: string }[]) => answers(faults).map((t) => [t.state, t.schedules.length, /isn.t allowed to read it/.test(t.reason ?? "")]);
    // A folder of each.
    assert.deepEqual(refused([{ op: "readdir", match: "claude-code-sessions" }, { op: "readdir", match: "codex/automations" }, { op: "openSync", match: "t3/userdata" }]),
      [["unreadable", 0, true], ["unreadable", 1, true], ["unreadable", 0, true]]);
    // A file of each.
    assert.deepEqual(refused([{ op: "readFile", match: "scheduled-tasks.json" }, { op: "readFile", match: "paused/automation.toml" }, { op: "openSync", match: "codex.db" }, { op: "copyFile", match: "statev2.sqlite" }]),
      [["unreadable", 0, true], ["unreadable", 1, true], ["unreadable", 0, true]]);
    // A prompt's file alone: its schedule stays, without the first line.
    assert.deepEqual(refused([{ op: "readFile", match: "SKILL.md" }])[0], ["unreadable", 2, true]);
    // The list of further agent folders: named for the two tools that have such folders (its own code, not EACCES).
    write(at("ws", ".dodd", "machine.yaml"), "version: 1\n");
    assert.deepEqual(refused([{ op: "readFileSync", match: "machine.yaml" }]).map((t) => t[0]), ["unreadable", "unreadable", "ok"]);
    fs.rmSync(at("ws", ".dodd", "machine.yaml"));
    // A mark of a staging or shared workspace that can't be looked at: nothing is read, and each tool says why.
    write(at("ws", "dodd.config.yaml"), "jobs: {}\n");
    for (const [op, match] of [["statSync", "staging.json"], ["statSync", "ws/dodd.config.yaml"], ["readFileSync", "ws/dodd.config.yaml"]] as const) {
      for (const t of answers([{ op, match }])) {
        assert.deepEqual([t.state, t.reason, t.schedules.length], ["unreadable", "It can't be told whether this workspace may read the agent tools.", 0], `${op} ${match}`);
      }
    }
    fs.rmSync(at("ws", "dodd.config.yaml"));
  });

  test("further agent folders are read; a list of them or settings that are damaged are named", async () => {
    const machine = at("ws", ".dodd", "machine.yaml");
    write(at("more-codex", "automations", "extra", "automation.toml"), automation("extra"));
    write(machine, `version: 1\nagentHomes:\n  codex:\n    extraHomes:\n      - ${JSON.stringify(at("more-codex"))}\n`);
    assert.equal((await read()).codex!.schedules.length, 3);
    write(machine, "version: [ half");
    let tools = await read();
    assert.deepEqual([tools["claude-code"]!.state, tools.codex!.state, tools.codex!.schedules.length, tools.t3!.state], ["unreadable", "unreadable", 2, "ok"]);
    assert.match(tools.codex!.reason!, /further agent folders/);
    fs.rmSync(machine);
    write(at("ws", "dodd.config.yaml"), "jobs: [ half");
    tools = await read();
    for (const t of Object.values(tools)) assert.deepEqual([t.state, t.schedules.length, typeof t.reason], ["unreadable", 0, "string"]);
    fs.rmSync(at("ws", "dodd.config.yaml"));
    assert.equal((await read()).codex!.state, "ok");
  });

  test("a shared workspace reads none of this computer's agent folders", async () => {
    for (const [file, content] of [["dodd.config.yaml", "instance:\n  kind: shared\n"], ["dodd.config.yaml", "instance:\n  staging: true\n"], [".dodd/staging.json", "{}"]] as const) {
      write(at("ws", file), content);
      for (const t of Object.values(await read())) assert.deepEqual([t.state, t.schedules.length, typeof t.reason], ["none", 0, "string"], content);
      fs.rmSync(at("ws", file));
    }
  });

  test("words and next run, across a clock change", async () => {
    const { atWords, codexSchedule, cronWords, everyWords, firstLine, nextCron, rruleWords, t3Schedule } = await import("../lib/outside-schedules");
    // London goes forward on 2027-03-28 at 01:00: 07:00 is 07:00Z before and 06:00Z after.
    assert.equal(nextCron("0 7 * * *", null, new Date("2027-03-27T05:00:00Z")), "2027-03-27T07:00:00.000Z");
    assert.equal(nextCron("0 7 * * *", null, NOW), "2027-03-28T06:00:00.000Z");
    assert.equal(nextCron("5 9 * * 1", null, NOW), "2027-03-29T08:05:00.000Z");
    assert.equal(nextCron("*/15 * * * *", null, new Date("2027-03-28T00:50:00Z")), "2027-03-28T01:00:00.000Z");
    assert.equal(nextCron("0 9 * * *", "Asia/Tokyo", NOW), "2027-03-28T00:00:00.000Z");
    assert.equal(nextCron("nonsense", null, NOW), null);

    assert.deepEqual(["0 7 * * *", "30 9 * * 1-5", "0 7 * * mon,thu", "0 8 * * 0", "*/15 * * * *", "0 */2 * * *", "15 * * * *", "0 6 3 * *", "*/45 * * * *", "0 7 * 2 *"].map(cronWords),
      ["Daily at 07:00", "Weekdays at 09:30", "Mon, Thu at 07:00", "Sundays at 08:00", "Every 15 minutes", "Every 2 hours", "Every hour at :15", "Monthly on day 3 at 06:00", "Cron */45 * * * *", "Cron 0 7 * 2 *"]);
    assert.deepEqual([everyWords(30_000), everyWords(5_400_000), everyWords(86_400_000), atWords(0, 0, [0, 1, 2, 3, 4, 5, 6])], ["Every 30 seconds", "Every 90 minutes", "Every day", "Daily at 00:00"]);

    const zoned = "DTSTART;TZID=America/New_York:20270101T090000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0";
    assert.deepEqual(rruleWords(zoned, NOW), { words: "Daily at 09:00", cron: "0 9 * * *", zone: "America/New_York" });
    // New York changed on 2027-03-14.
    const codex = (now: string) => codexSchedule({ id: "z", rrule: zoned, status: "ACTIVE" }, null, new Date(now));
    assert.deepEqual([codex("2027-03-13T00:00:00Z"), codex("2027-03-14T12:00:00Z")].map((s) => s && s !== "deleted" && [s.zone, s.nextRun]),
      [["America/New_York", "2027-03-13T14:00:00.000Z"], ["America/New_York", "2027-03-14T13:00:00.000Z"]]);
    assert.deepEqual(["FREQ=HOURLY;INTERVAL=1;BYMINUTE=0", "FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=18", "FREQ=MONTHLY;BYMONTHDAY=1", "FREQ=DAILY"].map((r) => rruleWords(r, NOW).words),
      ["Every hour", "Custom schedule", "Custom schedule", "Custom schedule"]);

    // Only a rule that is understood as a whole gives words and a next run; the start fills what BYHOUR leaves out.
    const from = (rule: string, start = "DTSTART:20270101T093000") => `${start}\nRRULE:${rule}`;
    for (const rule of [
      from("FREQ=DAILY\nEXDATE:20270401T090000"), from("FREQ=DAILY\nRDATE:20270401T100000"), from("FREQ=DAILY\nEXRULE:FREQ=WEEKLY"), from("FREQ=DAILY\nRRULE:FREQ=WEEKLY;BYDAY=MO"),
      from("FREQ=MINUTELY;INTERVAL=5;BYMINUTE=0"), from("FREQ=HOURLY;BYHOUR=9"), from("FREQ=HOURLY;BYMINUTE=0,30"), from("FREQ=DAILY;COUNT=3"), from("FREQ=DAILY;BYHOUR=9,17"),
      from("FREQ=DAILY", "DTSTART:20270401T090000"), from("FREQ=DAILY", "DTSTART;RANGE=ALL:20270101T090000"), from("FREQ=DAILY", "DTSTART;VALUE=DATE:20270101"), from("FREQ=DAILY", "DTSTART;TZID=No/Where:20270101T090000"),
    ]) assert.deepEqual([rruleWords(rule, NOW).words, rruleWords(rule, NOW).cron], ["Custom schedule", null], rule);
    assert.deepEqual(rruleWords(from("FREQ=DAILY", "DTSTART;VALUE=DATE-TIME;TZID=Asia/Tokyo:20270101T074500"), NOW), { words: "Daily at 07:45", cron: "45 7 * * *", zone: "Asia/Tokyo" });
    assert.deepEqual(rruleWords(from("FREQ=WEEKLY;BYDAY=MO;BYHOUR=18"), NOW), { words: "Mondays at 18:30", cron: "30 18 * * 1", zone: null });
    assert.deepEqual(rruleWords(from("FREQ=DAILY;BYMINUTE=5", "DTSTART:20270101T093000Z"), NOW), { words: "Daily at 09:05", cron: "5 9 * * *", zone: "UTC" });
    assert.equal(rruleWords(from("FREQ=HOURLY;BYMINUTE=15"), NOW).words, "Every hour at :15");

    // A stored next run counts only as a moment still to come; a stored text is never passed on.
    const next = (stored: unknown) => {
      const s = codexSchedule({ id: "s", rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", status: "ACTIVE" }, stored, NOW);
      return s && s !== "deleted" ? s.nextRun : "no row";
    };
    assert.deepEqual([null, Date.parse("2027-04-01T00:00:00Z"), 1, -5, 9e15, "soon"].map(next), ["2027-03-28T08:00:00.000Z", "2027-04-01T00:00:00.000Z", null, null, null, null]);
    assert.deepEqual(["2027-04-01T02:00:00+02:00", "2027-03-01T00:00:00Z", "<b>", 12].map((stored) => t3Schedule({ task_id: "t", enabled: 1, schedule_json: '{"type":"webhook"}', next_run_at: stored }, NOW)!.nextRun),
      ["2027-04-01T00:00:00.000Z", null, null, null]);

    const t3 = (schedule: object) => t3Schedule({ task_id: "t", enabled: 1, schedule_json: JSON.stringify(schedule), next_run_at: null }, NOW)?.words ?? null;
    assert.deepEqual([t3({ type: "once", runAt: "2027-04-02T10:30:00+00:00" }), t3({ type: "fixed_time", timeOfDay: "9:30" }), t3({ type: "webhook" }), t3({ type: "interval", everyMs: 0 })],
      ["Once on 2027-04-02 at 11:30", "Daily at 09:30", "When a webhook arrives", null]);
    assert.equal(firstLine(`\n  ${"x".repeat(300)}\ny`)!.length, 200);
  });
}
