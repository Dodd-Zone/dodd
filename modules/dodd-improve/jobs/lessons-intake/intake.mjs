// lessons-intake: read new session logs, improvement reports and memories into the
// lesson queue. Run by the scheduler (DODD_WORKSPACE_ROOT, DODD_MODULE_CONFIG), or
// by hand: DODD_HOME=<workspace> node intake.mjs
//
// It never writes a lesson; see packages/lessons/src/queue.mjs (runIntake).

import path from "node:path";
import { findWorkspace, memoryDirFor, readQueue, runIntake } from "../../../../packages/lessons/src/index.mjs";

const env = process.env;
const ws = env.DODD_WORKSPACE_ROOT?.trim() || findWorkspace(process.cwd(), env);
if (!ws) {
  console.error("lessons-intake: no workspace (DODD_WORKSPACE_ROOT or DODD_HOME)");
  process.exit(1);
}
let config = {};
try {
  config = JSON.parse(env.DODD_MODULE_CONFIG || "{}");
} catch {
  /* defaults */
}
const memDir = typeof config.memoryDir === "string" && config.memoryDir.trim() ? path.resolve(ws, config.memoryDir) : memoryDirFor(ws, env);

const whole = (v, fallback) => (Number.isInteger(v) && v >= 0 ? v : fallback);
const c = runIntake(ws, { memDir, maxNewPerWeek: whole(config.maxNewPerWeek, 5), expiryDays: Math.max(1, whole(config.expiryDays, 30)) });
const q = readQueue(ws);
const pending = q.items.filter((i) => i.status === "pending").length;
const recurring = Object.values(q.recurrences).reduce((s, list) => s + list.length, 0);
const notes = [
  c.unknownLessons ? `${c.unknownLessons} recurrence(s) of unknown lessons skipped` : "",
  c.claims ? `${c.claims} seen again (evidence added)` : "",
  c.reopened ? `${c.reopened} reopened` : "",
].filter(Boolean);
console.log(
  `lessons-intake: read ${c.logsRead} log(s)/report(s); +${c.candidates} candidate(s), +${c.recurrences} recurrence(s), +${c.memories} memory candidate(s), ${c.admitted} offered${notes.length ? `, ${notes.join(", ")}` : ""}. ` +
    `Queue: ${pending} pending, ${c.held} held back, ${recurring} recurrence(s) recorded.`,
);
// Bad input in some sources is a warning, not a failed run: everything valid was read,
// the bad sources stay unread (retried once fixed), and the Lessons page and Today list
// them from the queue's intake record. A run that cannot do its work throws (exit 1).
for (const e of c.errors) console.error(`lessons-intake: ${e.path}: ${e.error}`);
if (c.errors.length) {
  const sources = new Set(c.errors.map((e) => e.path)).size;
  console.log(`lessons-intake: warning: partial intake; ${c.errors.length} input error(s) in ${sources} source(s), affected sources remain retryable.`);
}
