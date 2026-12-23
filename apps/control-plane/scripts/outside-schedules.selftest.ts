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
});
delete process.env.DODD_SESSION_SOURCE;
const desktop = process.platform === "darwin" ? at("home", "Library", "Application Support", "Claude") : at("appdata", "Claude");
const sessions = path.join(desktop, "claude-code-sessions");

const NOW = new Date("2027-03-27T12:00:00Z");
const read = async () => Object.fromEntries((await (await import("../lib/data/outside-schedules")).loadOutsideSchedules(NOW)).tools.map((t) => [t.tool, t]));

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
    assert.match(tools.codex!.reason!, /database of Codex can't be read \(SQLITE_NOTADB\).*isn't in a form/);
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
      assert.deepEqual([t.state, t.schedules.length, /can't be read \(ENOTDIR\)/.test(t.reason!)], ["unreadable", left, true], tool);
      fs.rmSync(folder);
      fill();
      assert.equal((await read())[tool]!.state, "ok", tool);
    }
  });

  test("a file or folder that may not be read is named", async () => {
    const preload = pathToFileURL(fileURLToPath(new URL("../../../ops/scripts/lib/fault-preload.mjs", import.meta.url))).href;
    const refused = (faults: { op: string; match: string }[]) => {
      const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, fileURLToPath(import.meta.url)], {
        encoding: "utf8", env: { ...process.env, OUTSIDE_CHILD: root, DODD_FAULTS: JSON.stringify(faults.map((f) => ({ ...f, code: "EACCES", times: 9 }))) },
      });
      assert.equal(run.status, 0, run.stderr);
      return Object.values(JSON.parse(run.stdout) as Awaited<ReturnType<typeof read>>).map((t) => [t.state, t.schedules.length, /EACCES/.test(t.reason ?? "")]);
    };
    // A folder of each.
    assert.deepEqual(refused([{ op: "readdir", match: "claude-code-sessions" }, { op: "readdir", match: "codex/automations" }, { op: "statSync", match: "t3/userdata" }]),
      [["unreadable", 0, true], ["unreadable", 1, true], ["unreadable", 0, true]]);
    // A file of each.
    assert.deepEqual(refused([{ op: "readFile", match: "scheduled-tasks.json" }, { op: "readFile", match: "paused/automation.toml" }, { op: "statSync", match: "codex.db" }, { op: "statSync", match: "statev2.sqlite" }]),
      [["unreadable", 0, true], ["unreadable", 1, true], ["unreadable", 0, true]]);
    // A prompt's file alone: its schedule stays, without the first line.
    assert.deepEqual(refused([{ op: "readFile", match: "SKILL.md" }])[0], ["unreadable", 2, true]);
    // The list of further agent folders: named for the two tools that have such folders (its own code, not EACCES).
    write(at("ws", ".dodd", "machine.yaml"), "version: 1\n");
    assert.deepEqual(refused([{ op: "readFileSync", match: "machine.yaml" }]).map((t) => t[0]), ["unreadable", "unreadable", "ok"]);
    fs.rmSync(at("ws", ".dodd", "machine.yaml"));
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
    write(at("ws", "dodd.config.yaml"), "instance:\n  kind: shared\n");
    for (const t of Object.values(await read())) assert.deepEqual([t.state, t.schedules.length, typeof t.reason], ["none", 0, "string"]);
    fs.rmSync(at("ws", "dodd.config.yaml"));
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
    assert.deepEqual(rruleWords(zoned), { words: "Daily at 09:00", cron: "0 9 * * *", zone: "America/New_York" });
    // New York changed on 2027-03-14.
    const codex = (now: string) => codexSchedule({ id: "z", rrule: zoned, status: "ACTIVE" }, null, new Date(now));
    assert.deepEqual([codex("2027-03-13T00:00:00Z"), codex("2027-03-14T12:00:00Z")].map((s) => s && s !== "deleted" && [s.zone, s.nextRun]),
      [["America/New_York", "2027-03-13T14:00:00.000Z"], ["America/New_York", "2027-03-14T13:00:00.000Z"]]);
    assert.deepEqual(["FREQ=HOURLY;INTERVAL=1;BYMINUTE=0", "FREQ=WEEKLY;BYDAY=MO,FR;BYHOUR=18", "FREQ=MONTHLY;BYMONTHDAY=1", "FREQ=DAILY"].map((r) => rruleWords(r).words),
      ["Every hour", "Mon, Fri at 18:00", "Custom schedule", "Custom schedule"]);

    const t3 = (schedule: object) => t3Schedule({ task_id: "t", enabled: 1, schedule_json: JSON.stringify(schedule), next_run_at: null })?.words ?? null;
    assert.deepEqual([t3({ type: "once", runAt: "2027-04-02T10:30:00+00:00" }), t3({ type: "fixed_time", timeOfDay: "9:30" }), t3({ type: "webhook" }), t3({ type: "interval", everyMs: 0 })],
      ["Once on 2027-04-02 at 11:30", "Daily at 09:30", "When a webhook arrives", null]);
    assert.equal(firstLine(`\n  ${"x".repeat(300)}\ny`)!.length, 200);
  });
}
