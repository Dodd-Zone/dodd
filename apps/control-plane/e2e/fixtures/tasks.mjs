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

const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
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
