// A made-up workspace with the tasks of frame 0035, for e2e/specs/30-tasks-list.spec.mjs: 24 open ones in three projects, 61 in all.
import fs from "node:fs";
import path from "node:path";

const DAY = 24 * 3600_000;
/** Key, name, tasks done, and the open ones: number, title, owner, days until it is due, priority, status. */
const PROJECTS = [
  ["ATLAS", "Payments platform", 4, [
    [143, "Audit idempotency key TTL in webhook worker", "ai", -3, 1, "waiting"], [148, "Verify dead-letter queue alert threshold", "me", 0, 2, "todo"],
    [151, "Rotate staging gateway signing secret", "ai", 0, 3, "doing"], [142, "Retry failed payouts after bank timeout", "me", 3, 1, "doing"],
    [154, "Add 429 Retry-After header unit tests", "me", 4, 2, "todo"], [157, "Normalize regional gateway error codes", "ai", 5, 2, "todo"],
    [160, "Confirm max retry window in gateway config", "ai", 6, 2, "todo"], [163, "Publish payout worker v2.4.1 release notes", "me", 7, 3, "todo"],
    [166, "Backfill settlement ledger checksums", "ai", 9, 3, "todo"],
  ]],
  ["NOVA", "Invoice tax engine", 3, [
    [89, "Reconcile nightly invoice rounding diffs", "me", -3, 1, "todo"], [92, "Export Q4 tax ledger summary CSV", "me", 0, 3, "todo"],
    [84, "Backfill EU VAT reverse-charge codes", "ai", 3, 2, "doing"], [95, "Verify multi-currency credit memo rounding", "ai", 6, 2, "todo"],
    [98, "Archive Q3 tax exemption certificates", "me", 7, 3, "todo"], [101, "Sync invoice PDF links to ledger", "ai", 8, 2, "todo"],
    [104, "Validate SEPA batch settlement totals", "me", 9, 3, "todo"],
  ]],
  ["ORBIT", "Webhook delivery", 4, [
    [61, "Replay events lost in the queue move", "ai", -1, 1, "todo"], [64, "Sign outbound events with the new key", "ai", 1, 1, "doing"],
    [66, "Ask partners which events they still read", "me", 2, 2, "waiting"], [67, "Write the retry schedule for partners", "me", 5, 2, "todo"],
    [70, "Drop the old event format", "ai", 12, 3, "blocked"], [71, "Compare delivery times by region", "ai", 14, 3, "todo"],
    [73, "Name an owner for the status page", "me", null, 2, "todo"], [74, "Collect feedback on the event browser", "me", null, 3, "todo"],
  ]],
  ["KITE", "Partner portal", 26, []],
];
const NOTES = "Confirm exponential backoff caps at 15 minutes and logs the final attempt before moving the payload to dead-letter storage.\n\n## Checklist\n\n- [x] Confirm max retry window in config\n- [x] Normalize regional gateway error codes\n- [ ] Add unit test for 429 Retry-After header\n- [ ] Verify dead-letter queue alert threshold\n- [ ] Update runbook for manual replay\n";

// Whole or not at all, as Dodd writes: the dashboard under test reads these files while a spec changes them.
export const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
};
const day = (days) => new Date(Date.now() + days * DAY).toLocaleDateString("sv");

/** The file of a task, by the number in its id. */
export const fileOf = (ws, n) => path.join(ws, "content", "tasks", `T-${String(n).padStart(4, "0")}-task.md`);

/** Writes one task; `updated` moves with every call, so a page that has it open sees a newer file. */
export function writeTask(ws, n, { title, body = "", due, done, ...fields }) {
  const at = new Date(Date.now() - (done ?? 0) * DAY).toISOString();
  const all = { id: `T-${String(n).padStart(4, "0")}`, title, status: "todo", owner: "me", ...fields, ...(due === undefined || due === null ? {} : { due: day(due) }), created: at, updated: at, ...(done === undefined ? {} : { done_at: at }) };
  put(fileOf(ws, n), `---\n${Object.entries(all).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\n${body}`);
}

/** The ids by key: { "ATLAS-142": 4 }. */
export function writeTasks(ws) {
  const numbers = {};
  let n = 0;
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  put(path.join(ws, "content", "tasks", "settings.yaml"), `projects:\n${PROJECTS.map(([key, name]) => `  - { key: ${key}, name: ${name} }`).join("\n")}\n`);
  for (const [project, , closed, open] of PROJECTS) {
    for (const [number, title, owner, due, priority, status] of open) {
      const key = `${project}-${number}`;
      numbers[key] = ++n;
      writeTask(ws, n, { key, title, owner, due, status, project, priority: `p${priority}`, labels: priority === 1 ? ["urgent"] : [], body: key === "ATLAS-142" ? NOTES : `Notes of ${key}.\n` });
    }
    for (let i = 1; i <= closed; i++) writeTask(ws, ++n, { key: `${project}-${i}`, title: `Finished step ${i} of ${project}`, status: i === closed && closed > 4 ? "dropped" : "done", owner: "ai", project, done: i * 3 });
  }
  return numbers;
}

/** `count` more open tasks, as many as a real workspace has; returns the function that takes them away. */
export function writeMany(ws, count) {
  const ids = Array.from({ length: count }, (_, i) => 1000 + i);
  ids.forEach((id, i) => writeTask(ws, id, { title: `Task ${i + 1} of many`, project: ["ATLAS", "NOVA", "ORBIT"][i % 3], due: (i % 40) + 10, status: i % 4 ? "done" : "todo", ...(i % 4 ? { done: i % 60 } : {}), body: "What was found, what was tried and what is next, in a few lines.\n".repeat(30) }));
  return () => ids.forEach((id) => fs.rmSync(fileOf(ws, id)));
}

/** The task of frame 0035 and an agent's, after writeTasks(). */
export const MINE = "T-0004", AGENTS = "T-0003";
const SESSIONS = ["Fix payout queue timeout backoff", "Read the bank timeout taxonomy", "Test the dead-letter retries"].map((title, i) => [`7a3f0b2${i}-1111-4222-8333-44445555666${i}`, title]);
export const commentsFile = (ws, id) => path.join(ws, "content", "tasks", "comments", `${id}.jsonl`);
export const writeComment = (ws, id, n, name, text, ago, session) => {
  const at = new Date(Date.now() - ago).toISOString();
  fs.mkdirSync(path.dirname(commentsFile(ws, id)), { recursive: true });
  fs.appendFileSync(commentsFile(ws, id), `${JSON.stringify({ id: `C-0000000${n}`, at, author: { kind: name === "me" ? "me" : "agent", name }, text, session })}\n`);
};
/** An agent works on it since `ago` ms. */
export const writeWorks = (ws, id, ago, session = "agent-0001") =>
  put(path.join(ws, ".dodd", "presence", `${session}.json`), JSON.stringify({ session, harness: "claude-code", task: id, branch: "feat/retries", startedAt: new Date(Date.now() - ago).toISOString(), lastSeen: new Date().toISOString(), lastEvent: "tool" }));

/** Everything the two can be tied to: a mission, a roadmap step, sessions with a title (in the home `claude`), comments, files and links. */
export function writeAround(ws, claude) {
  put(path.join(ws, "content", "missions", "payouts-reliability", "README.md"), "---\ntitle: Payouts reliability\nstatus: active\nproject: ATLAS\n---\n\n# Payouts reliability\n");
  put(path.join(ws, "content", "roadmaps", "payments-2027", "README.md"), "---\ntype: roadmap\ntitle: Payments 2027\n---\n");
  put(path.join(ws, "content", "roadmaps", "payments-2027", "streams", "retries.yaml"), "stream: retries\ntitle: Retries and backoff\nmission: missions/payouts-reliability\nphases:\n  - id: \"1\"\n    title: Work\n    items:\n      - { id: e, title: Retry failed payouts after bank timeout, task: ATLAS-142 }\n");
  put(path.join(ws, "content", "vault", "runbook.md"), "# Runbook\n");
  for (const [session, title] of SESSIONS) {
    const line = (type, content, minutes) => JSON.stringify({ type, sessionId: session, cwd: ws, timestamp: new Date(Date.now() - minutes * 60_000).toISOString(), message: { role: type, content } });
    put(path.join(claude, "projects", "atlas", `${session}.jsonl`), `${line("user", title, 90)}\n${line("assistant", "Done.", 80)}\n`);
  }
  const more = { links: ["[[payouts-reliability]]", "https://github.com/example/payments/pull/48"], sessions: [...SESSIONS.map(([id]) => id)] };
  writeTask(ws, 4, {
    key: "ATLAS-142", title: "Retry failed payouts after bank timeout", owner: "me", due: 3, status: "doing", project: "ATLAS", priority: "p1", labels: ["urgent"], body: NOTES,
    refs: ["content/vault/runbook.md", "content/vault/old-runbook.md"], estimate: "2d", branch: "feat/retries", ...more,
  });
  writeTask(ws, 3, {
    key: "ATLAS-151", title: "Rotate staging gateway signing secret", owner: "ai", due: 0, status: "doing", project: "ATLAS", priority: "p3", ...more, links: ["[[payouts-reliability]]"],
    body: "## Brief\n\nMake a new secret, let both work for a day, then take the old one away.\n\n- [x] Make the new secret\n- [ ] Take the old one away\n",
  });
  writeComment(ws, MINE, 1, "claude-code", "Verified the 15m backoff limit against the bank timeout specs. The payload stays idempotent.", 74 * 60_000);
  writeComment(ws, MINE, 2, "me", "Good. The gateway config matches the standard limits.", 58 * 60_000);
  writeComment(ws, AGENTS, 1, "codex", "The new secret is in place. The old one goes tomorrow.", 34 * 60_000);
  writeWorks(ws, AGENTS, 12 * 60_000);
}
