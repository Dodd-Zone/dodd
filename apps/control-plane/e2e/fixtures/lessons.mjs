// A made-up workspace with lessons as in frame 0059, for e2e/specs/34-lessons-list.spec.mjs and scripts/lessons-read.selftest.ts:
// three that came back, four that work, two never used, one superseded, and one that is new and waits for approval.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const PROMPT = { prompt: ["payout", "bank"] };
const TOOL = { tools: ["^Bash$"], input: ["deploy"] };
/** Id, title, how it is delivered, deliveries in 14 days, hours since the last one, how often its problem came back. */
const LESSONS = [
  ["check-bank-cutoff-times", "Check the bank's cut-off time before retrying", { triggers: PROMPT }, 18, 2, 3], ["verify-webhook-replays", "Verify webhook replay window before resending", { triggers: TOOL }, 14, 4, 2],
  ["log-upstream-timeout-code", "Record upstream HTTP status on bank timeout", { always: true }, 22, 74, 1],
  ["prefer-small-prs", "Keep pull requests scoped to one task", { always: true }, 41, 1, 0], ["use-idempotency-keys-refunds", "Preserve idempotency keys across refund retries", { guard: "ask", triggers: TOOL }, 29, 6, 0],
  ["check-eu-vat-rounding", "Round EU VAT line items at invoice total", { triggers: PROMPT, category: "topic" }, 15, 26, 0], ["run-soak-test-before-release", "Run staging webhook soak test before tagging", { triggers: TOOL }, 0, 500, 0],
  ["audit-legacy-csv-exporter", "Check legacy CSV encoding on KITE exports", { triggers: PROMPT, category: "reference" }, 0, 0, 0], ["verify-helix-archive-bucket", "Confirm archive retention tag on HELIX", { triggers: TOOL }, 0, 0, 0],
  ["split-dead-letter-replays", "Split dead-letter replays by bank partner", { triggers: PROMPT, status: "superseded", superseded_by: "verify-webhook-replays" }, 0, 700, 0],
];
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
export const lessonFile = (ws, id) => path.join(ws, "content", "vault", "lessons", id, "README.md");
export const stateFile = (ws, name) => path.join(ws, ".dodd", "lessons", name);
export function writeLesson(ws, id, title, { summary = `${title}. The reason is in the log of the session.`, ...more } = {}) {
  const fields = { type: "lesson", id, title, summary, category: "action", status: "active", severity: "medium", triggers: {}, created: "2026-10-01", last_verified: "2026-12-01", sources: ["missions/2026-12-01-payouts/README.md"], ...more };
  put(lessonFile(ws, id), `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\nThe whole story of ${id}.\n`);
}
// One that says no `why`, as an older queue may have it: the page shows it all the same.
const candidate = (cid, title, status) => ({ cid, status, created: new Date().toISOString(), why: cid === "c1" ? undefined : "It came up twice.", source: { kind: "session", path: `missions/2026-12-01-payouts/sessions/${cid}/summary.md`, session: cid, date: "2026-12-20" }, draft: { title, summary: `${title}.`, triggers: {} }, evidence: [] });

/** `lessons`: the module @dodd/lessons, whose approval of these lessons is the start. */
export function writeLessons(ws, lessons, now = Date.now()) {
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  const [log, recurrences] = [[], {}];
  for (const [id, title, more, n, hours, back] of LESSONS) {
    writeLesson(ws, id, title, more);
    const at = (h) => ({ at: new Date(now - h * HOUR).toISOString(), session: "s-1", agent: null, event: "UserPromptSubmit", tool: null, cwd: "", lesson: id });
    // The last one, and the others some hours before it; `n` counts only those of 14 days.
    if (hours) log.push(at(hours), ...Array.from({ length: Math.max(0, n - 1) }, (_, i) => at(hours + (i + 1) * 2)));
    if (back) recurrences[id] = Array.from({ length: back }, (_, i) => ({ key: `${id}-${i}`, path: `missions/2026-12-01-payouts/sessions/case-${i}/summary.md`, session: `case-${i}`, date: `2026-12-${20 - i}`, claudeSession: null, fired: i === 0, what: ["Retry payouts after bank timeout", "Bank B timeout log review", "Payout batch settlement check"][i], recordedAt: `2026-12-${20 - i}T10:00:00Z` })).reverse();
  }
  put(stateFile(ws, "fired.jsonl"), `${log.sort((a, b) => a.at.localeCompare(b.at)).map((e) => JSON.stringify(e)).join("\n")}\n`);
  put(stateFile(ws, "queue.json"), JSON.stringify({ version: lessons.readQueue(ws).version, seen: {}, items: [candidate("c1", "Ask before a refund above the limit", "pending"), candidate("c2", "Name the bank in every alert", "pending")], recurrences, escalations: {}, memoryBaseline: null }));
  lessons.createBaseline(ws, (id) => fs.readFileSync(lessonFile(ws, id), "utf8"));
  // After the approval: a new lesson, and a change of one.
  writeLesson(ws, "name-the-ledger", "Name the ledger in every correction", { triggers: PROMPT });
  writeLesson(ws, "check-eu-vat-rounding", "Round EU VAT line items at invoice total", { triggers: PROMPT, category: "topic", always: true });
}
