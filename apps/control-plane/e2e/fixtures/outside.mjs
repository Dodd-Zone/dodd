// Made-up schedules of Claude Code, Codex and T3, two of each and one of them switched off, as their own apps store them. For
// e2e/specs/33-jobs-outside.spec.mjs, scripts/jobs-outside-read.selftest.ts and the states of Jobs in e2e/lab. Everything lies in `dir`,
// also the user's home: with outsideEnv() a dashboard sees these schedules and no real ones.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MINUTE = 60_000;
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** Every place that is looked at, on each system. */
export const outsideEnv = (dir) => {
  const at = (name) => path.join(dir, name);
  return { HOME: at("home"), USERPROFILE: at("home"), XDG_CONFIG_HOME: at("config"), APPDATA: at("config"), LOCALAPPDATA: at("local"), CLAUDE_CONFIG_DIR: at("claude"), CODEX_HOME: at("codex"), T3CODE_HOME: at("t3"), AGY_HOME: at("agy"), ANTIGRAVITY_HOME: at("agy") };
};

const claudeFile = (dir, org) => path.join(process.platform === "darwin" ? path.join(dir, "home", "Library", "Application Support") : path.join(dir, "config"), "Claude", "claude-code-sessions", "account-1", org, "scheduled-tasks.json");
const claudeTasks = (dir, org, scheduledTasks) => put(claudeFile(dir, org), JSON.stringify({ scheduledTasks }));
const automation = (dir, id) => path.join(dir, "codex", "automations", id, "automation.toml");
const codexTask = (dir, id, name, prompt, status, rrule) => put(automation(dir, id), `version = 1\nid = "${id}"\nname = "${name}"\nprompt = "${prompt}"\nstatus = "${status}"\nrrule = "${rrule}"\n`);
const t3File = (dir) => path.join(dir, "t3", "userdata", "statev2.sqlite");

/** Minutes to the next Monday at 02:00 in Asia/Yerevan, the zone of the made-up jobs: four hours ahead all year. */
function toMondayAtTwo() {
  const at = new Date(Date.now());
  at.setUTCHours(22, 0, 0, 0);
  while (at.getUTCDay() !== 0 || at.getTime() <= Date.now()) at.setUTCDate(at.getUTCDate() + 1);
  return (at.getTime() - Date.now()) / MINUTE;
}

/** [id, title, prompt, on, schedule, minutes to the next run] */
const t3Tasks = () => [
  ["dependency-check", "Dependency check", "Look for updates of the dependencies.", 1, { type: "fixed_time", timeOfDay: "02:00", weekdays: [1] }, toMondayAtTwo()],
  ["watch-tests", "Watch the tests", "Run the tests again.", 0, { type: "interval", everyMs: 15 * MINUTE }, null],
];
/** A schedule in a form that Dodd doesn't know. */
export const ODD = ["lunar", "By the moon", "Look up.", 1, { type: "lunar", phase: 1 }, null];

export function writeT3(dir, tasks = t3Tasks()) {
  const file = t3File(dir);
  fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE scheduled_tasks (task_id TEXT PRIMARY KEY, title TEXT, prompt TEXT, enabled INTEGER, schedule_json TEXT, next_run_at TEXT)");
  const add = db.prepare("INSERT INTO scheduled_tasks VALUES (?, ?, ?, ?, ?, ?)");
  for (const [id, title, prompt, on, schedule, next] of tasks) add.run(id, title, prompt, on, JSON.stringify(schedule), next === null ? null : new Date(Date.now() + next * MINUTE).toISOString());
  db.close();
}

export function writeOutside(dir) {
  claudeTasks(dir, "org-1", [
    { id: "morning-brief", displayName: "Morning brief", enabled: true, cronExpression: "0 7 * * *" },
    { id: "weekly-tidy", displayName: "Weekly tidy", enabled: false, cronExpression: "30 9 * * 1-5" },
  ]);
  put(path.join(dir, "claude", "scheduled-tasks", "morning-brief", "SKILL.md"), "---\nname: Morning brief\n---\n\nSum up what happened in the night.\nThen stop.\n");
  codexTask(dir, "nightly", "Nightly triage", "Sort the new issues.", "ACTIVE", "FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=5");
  codexTask(dir, "log-watch", "Log watch", "Look for errors in the logs.", "PAUSED", "FREQ=MINUTELY;INTERVAL=30");
  writeT3(dir);
}

/** Something of the tool can't be read. What could be read before stays, but for T3, whose schedules are all in the one file. */
export const damage = {
  "claude-code": (dir) => put(claudeFile(dir, "org-2"), "{ half"),
  codex: (dir) => put(automation(dir, "broken"), "no toml {{{"),
  t3: (dir) => put(t3File(dir), "This is no database, only words that are long enough to be refused as the head of one."),
};
export const mend = {
  "claude-code": (dir) => fs.rmSync(path.dirname(claudeFile(dir, "org-2")), { recursive: true, force: true }),
  codex: (dir) => fs.rmSync(path.dirname(automation(dir, "broken")), { recursive: true, force: true }),
  t3: (dir) => writeT3(dir),
};
/** The tool has none any more. */
export const forget = {
  "claude-code": (dir) => claudeTasks(dir, "org-1", []),
  codex: (dir) => fs.rmSync(path.join(dir, "codex", "automations"), { recursive: true, force: true }),
  t3: (dir) => writeT3(dir, []),
};
