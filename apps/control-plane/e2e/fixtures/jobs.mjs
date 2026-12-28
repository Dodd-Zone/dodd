// A made-up workspace with the jobs of frame 0047 in two packs, beside the five of the core that every install lists: 16 jobs, 14 of them on, one failing, one off,
// one that another scheduler runs. For e2e/specs/33-jobs-list.spec.mjs and scripts/jobs-read.selftest.ts. Its zone is Asia/Yerevan.
import fs from "node:fs";
import path from "node:path";
import { openRunStore } from "../../../../packages/run-state/src/store.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
export const ZONE = "Asia/Yerevan";
/** Pack, purpose, name, what it does, agent or script, cron (in ZONE), minutes to its next run where it runs often. */
const JOBS = [
  ["studio-tools", "Knowledge", "content-review", "Checks lessons, links and stale content", "claude", "0 3 * * *"], ["studio-tools", "Knowledge", "lessons-digest", "Summarizes recent engineering lessons into daily notes", "node", "30 6 * * *"],
  ["studio-tools", "Knowledge", "content-health", "Validates internal links and doc freshness", "node", "0 * * * *", 18], ["studio-tools", "Reports", "daily-brief", "Compiles morning priorities and open decisions", "claude", "0 7 * * *"],
  ["studio-tools", "Reports", "weekly-review", "Drafts weekly project health and delivery summary", "claude", "0 8 * * 1"], ["studio-tools", "Housekeeping", "backup-nightly", "Archives workspace state and snapshots", "node", "0 2 * * *"],
  ["studio-tools", "Housekeeping", "session-index", "Indexes recent agent session transcripts", "node", "*/15 * * * *", 4], ["inbound-mail", "Sources", "support-mail-read", "Imports incoming support threads to Inbox", "node", "*/5 * * * *", 2],
  ["inbound-mail", "Sources", "github-issues-read", "Syncs open repository issues with project queues", "node", "*/10 * * * *", 6], ["inbound-mail", "Sources", "billing-alerts-read", "Parses bank and settlement notices", "node", "*/15 * * * *", 9],
  ["inbound-mail", "Reports", "cloud-digest", "Sums up the mail of the week in the cloud", "claude", "0 9 * * 5"],
];

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
/** Where the modules of a pack lie. Each pack has one, of the same name. */
export const modulesOf = (ws, pack) => path.join(ws, "packs", pack, "modules");
export const definition = (ws, name) => {
  const pack = JOBS.find((j) => j[2] === name)[0];
  return path.join(modulesOf(ws, pack), pack, "jobs", name, "config.yaml");
};
export const configFile = (ws) => path.join(ws, "dodd.config.yaml");

export function writeJobs(ws) {
  put(configFile(ws), "moduleRoots: [packs/studio-tools/modules, packs/inbound-mail/modules]\nidentity:\n  name: Avery Lane\n");
  for (const pack of ["studio-tools", "inbound-mail"]) {
    put(path.join(ws, "packs", pack, "package.json"), JSON.stringify({ name: pack, version: "1.0.0" }));
    put(path.join(modulesOf(ws, pack), pack, "dodd.module.yaml"), `name: ${pack}\ndescription: Made-up jobs.\n`);
  }
  for (const [, category, name, summary, runner, cron] of JOBS) {
    const dir = path.dirname(definition(ws, name));
    const how = runner === "claude" ? 'model: default\nallowedTools: ["Read"]\n' : 'model: none\nexec: { command: node, args: ["run.mjs"], base: job }\n';
    put(definition(ws, name), `name: ${name}\ndescription: ${summary}.\nfrequency: daily\ncron: "${cron}"\ntimezone: ${ZONE}\ndisplay: { name: ${name}, label: XX, color: "#888888", summary: "${summary}", category: ${category} }\nrunner: ${runner}\n${how}managedBy: ${name === "cloud-digest" ? "cowork" : "jobs"}\noutput: content/ops-runs/${name}\n`);
    if (runner === "claude") put(path.join(dir, "prompt.md"), "Do nothing.\n");
    else put(path.join(dir, "run.mjs"), 'console.log("done");\n');
  }
}

/** The next time a daily or weekly cron comes round in ZONE, which is four hours ahead all year. */
function nextOf(cron, now) {
  const [minute, hour, , , weekday] = cron.split(" ").map(Number);
  for (let day = 0; day < 8; day++) {
    const at = Math.floor((now + 240 * MINUTE) / DAY) * DAY + day * DAY + (hour * 60 + minute - 240) * MINUTE;
    if (at > now && (Number.isNaN(weekday) || new Date(at + 240 * MINUTE).getUTCDay() === weekday)) return at;
  }
}

/** The run history. `run` adds one, which `end` ends when it was still running; `due` says when a job starts next. */
export function openRuns(ws) {
  const dir = path.join(ws, ".dodd", "jobs");
  fs.mkdirSync(dir, { recursive: true });
  const store = openRunStore(path.join(dir, "run-state.db"));
  const run = (jobName, minutesAgo, status = "success", more = {}) => {
    const at = Date.now() - minutesAgo * MINUTE;
    const id = store.startRun({ jobName, trigger: "cron", startedAt: new Date(at).toISOString() });
    if (status !== "running") store.finishRun(id, { status, exitCode: status === "failed" ? 1 : 0, durationMs: 4200, endedAt: new Date(at + 4200).toISOString(), costUsd: 0, error: status === "failed" ? "exit 1: the lesson index is locked" : null, ...more });
    return id;
  };
  const due = (name, minutes) => store.setNextDue(name, minutes === null ? null : new Date(Date.now() + minutes * MINUTE).toISOString());
  const end = (id) => store.finishRun(id, { status: "success", exitCode: 0, durationMs: 4200, endedAt: new Date().toISOString(), costUsd: 0, error: null });
  return { run, end, due, raw: store.raw, close: () => store.close() };
}

export function writeRuns(ws) {
  const runs = openRuns(ws);
  const now = Date.now();
  for (const [, , name, , , cron, often] of JOBS) {
    if (name === "cloud-digest") continue;
    const every = often ? 60 : cron.endsWith("1") ? 7 * 1440 : 1440;
    for (let i = 12; i > 0; i--) runs.run(name, i * every - 5, name === "content-review" && i === 1 ? "failed" : "success");
    runs.due(name, often ?? (nextOf(cron, now) - now) / MINUTE);
  }
  for (const [name, minute] of [["lessons-intake", 690], ["proposals-intake", 695], ["release-check", 725]]) {
    if (name !== "release-check") for (let i = 10; i > 0; i--) runs.run(name, i * 1440 - 5);
    runs.due(name, (nextOf(`${minute % 60} ${Math.floor(minute / 60)} * * *`, now) - now) / MINUTE);
  }
  runs.run("maintenance-review", 5000, "success", { degraded: true, deniedTools: ["WebFetch"] });
  const today = new Date(now);
  runs.due("maintenance-review", (Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1, 9, 30) - now) / MINUTE);
  for (let i = 7; i > 0; i--) runs.run("dodd-improve-weekly", (i + 3) * 7 * 1440);
  runs.close();
}

/** Says that a scheduler starts the jobs of this workspace, as a supervised one does; returns the function that stops saying so. */
export function writeLease(ws) {
  const file = path.join(ws, ".dodd", "run", "scheduler.lease.json");
  const startedAt = new Date().toISOString();
  const beat = () => put(file, JSON.stringify({ pid: process.pid, instanceId: "made-up", startedAt, heartbeatAt: new Date().toISOString() }));
  beat();
  const beats = setInterval(beat, 5000);
  return () => {
    clearInterval(beats);
    fs.rmSync(file, { force: true });
  };
}
