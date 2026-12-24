// A made-up workspace with the missions of frame 0044, for e2e/specs/36-missions-list.spec.mjs: 24 active ones of 34, a question that waits
// for the owner and an agent that works on the first one.
import fs from "node:fs";
import path from "node:path";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** Key, title, checkpoints done and all of them, age. */
const ACTIVE = [
  ["ATLAS", "Payouts reliability", 4, 9, HOUR / 5], ["NOVA", "EU tax rates 2027", 6, 8, HOUR], ["ORBIT", "Webhook replay", 2, 7, 3 * HOUR],
  ["ATLAS", "Bank connectors", 9, 20, 4 * HOUR], ["HELIX", "Session hardening", 3, 6, 26 * HOUR], ["VERGE", "Checkout redesign", 7, 12, 27 * HOUR],
  ["PULSE", "Metrics store migration", 1, 10, 2 * DAY], ["ORBIT", "Dead letter tooling", 4, 8, 2.1 * DAY], ["KITE", "Partner exports", 2, 5, 3 * DAY],
  ["ZEPHYR", "Docs refresh", 3, 4, 5 * DAY], ["LUMEN", "Search speed", 0, 6, 6 * DAY], ["CORAL", "Signing key rotation", 1, 3, 7 * DAY],
  ["ATLAS", "Settlement ledger audit", 3, 5, 8 * DAY], ["NOVA", "Credit memo rounding", 2, 8, 14 * DAY], ["HELIX", "Mobile timeout copy", 2, 4, 15 * DAY],
  ["PULSE", "Alert threshold tuning", 2, 6, 21 * DAY], ["VERGE", "Guest checkout flow", 4, 10, 22 * DAY], ["KITE", "Regional CSV schemas", 4, 6, 31 * DAY],
  ["ORBIT", "Event browser", 1, 4, 33 * DAY], ["LUMEN", "Synonyms per language", 0, 3, 35 * DAY], ["CORAL", "Certificate inventory", 2, 2, 38 * DAY],
  ["ZEPHYR", "Style guide", 5, 9, 40 * DAY], ["HELIX", "Passkeys", 0, 0, 44 * DAY], [null, "Office move", 0, 0, 50 * DAY],
];
const OTHERS = [
  ["draft", ["ATLAS", "Instant payouts", 0, 5, 9 * DAY], ["NOVA", "Digital invoices", 0, 0, 12 * DAY], ["KITE", "Partner sandbox", 0, 4, 20 * DAY]],
  ["on-hold", ["ORBIT", "Queue move", 3, 7, 16 * DAY], ["PULSE", "Cost dashboard", 1, 5, 28 * DAY]],
  ["complete", ["ATLAS", "Retry budget", 6, 6, 45 * DAY], ["NOVA", "VAT 2026", 8, 8, 60 * DAY], ["HELIX", "Token refresh", 4, 4, 70 * DAY], ["VERGE", "Cart rewrite", 9, 9, 80 * DAY], ["ZEPHYR", "Old docs", 3, 3, 90 * DAY]],
];
export const slugOf = (title) => title.toLowerCase().replaceAll(" ", "-");
export const readme = (ws, title) => path.join(ws, "content", "missions", slugOf(title), "README.md");

const put = (file, text, age = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const at = new Date(Date.now() - age);
  fs.utimesSync(file, at, at);
};
const day = (days) => new Date(Date.now() + days * DAY).toLocaleDateString("sv");

/** Writes one mission with a roadmap stream of its own. */
export function writeMission(ws, title, { project, status = "active", done = 0, total = 0, age = 0 } = {}) {
  const slug = slugOf(title);
  put(readme(ws, title), `---\ntype: mission\ntitle: ${title}\nstatus: ${status}\n${project ? `project: ${project}\n` : ""}---\n\n# ${title}\n\nWhat this mission is about.\n`, age);
  if (!total) return;
  const steps = Array.from({ length: total }, (_, i) => `      - { id: s${i + 1}, title: Step ${i + 1}, status: ${i < done ? "done" : "todo"} }`);
  put(path.join(ws, "content", "roadmaps", "others", "streams", `${slug}.yaml`), `stream: ${slug}\ntitle: ${title}\nmission: missions/${slug}\nphases:\n  - id: "1"\n    title: Work\n    items:\n${steps.join("\n")}\n`, age);
}
export function removeMission(ws, title) {
  fs.rmSync(path.dirname(readme(ws, title)), { recursive: true, force: true });
  fs.rmSync(path.join(ws, "content", "roadmaps", "others", "streams", `${slugOf(title)}.yaml`), { force: true });
}

/** Number, key, title, owner, days until it is due, status. */
const TASKS = [
  [142, "Retry failed payouts after bank timeout", "me", 3, "doing"], [143, "Audit idempotency key TTL in webhook worker", "ai", -3, "waiting"],
  [148, "Verify dead-letter queue alert threshold", "me", 0, "todo"], [150, "Backoff limits per bank", "ai", 7, "todo"], [154, "Add 429 Retry-After header unit tests", "me", 4, "todo"],
  [159, "Add Bank B holiday calendar check", "ai", 8, "todo"], [171, "Retry report for finance", "me", 9, "todo"], [172, "Preserve idempotency keys on 429 retry", "ai", 10, "todo"],
  [173, "Tell partners about the new limits", "me", 12, "todo"], [131, "Classify bank timeouts", "ai", null, "done"], [133, "Log bank response codes", "ai", null, "done"],
];
const taskId = (n) => `T-0${n}`;
export const taskFile = (ws, n) => path.join(ws, "content", "tasks", `${taskId(n)}-task.md`);
export const RETRIES = (ws) => path.join(ws, "content", "roadmaps", "payments-2027", "streams", "retries.yaml");

export function writeMissions(ws) {
  put(path.join(ws, "dodd.config.yaml"), "moduleRoots: []\nidentity:\n  name: Avery Lane\n");
  put(path.join(ws, "content", "tasks", "settings.yaml"), `projects:\n${[...new Set(ACTIVE.map(([key]) => key).filter(Boolean))].map((key) => `  - { key: ${key}, name: ${key} }`).join("\n")}\n`);
  put(path.join(ws, "content", "roadmaps", "others", "README.md"), "---\ntype: roadmap\ntitle: Other work\n---\n", 60 * DAY);
  for (const [status, ...missions] of [["active", ...ACTIVE.slice(1)], ...OTHERS]) for (const [project, title, done, total, age] of missions) writeMission(ws, title, { project, status, done, total, age });

  // The first one, with everything a mission can have.
  const [project, title, , , age] = ACTIVE[0];
  writeMission(ws, title, { project, age });
  put(readme(ws, title), `---
type: mission
title: ${title}
status: active
project: ${project}
started: ${day(-21)}
---

# ${title}

## Goal

Keep payouts moving when a bank connector times out or answers with an error, without a transfer that is sent twice.

## Scope

- Keep the idempotency key across every retry
- Cap the backoff of each bank connector
- Retire the manual recovery script

| Connector | Cut-off | Longest backoff |
| --- | --- | --- |
| Bank A | None | 900 s |
| Bank B | 17:00 | Next day |
`, age);
  for (const [n, name, owner, due, status] of TASKS) {
    const fields = { id: taskId(n), key: `ATLAS-${n}`, title: name, status, owner, project: "ATLAS", links: ["[[payouts-reliability]]"], ...(due === null ? {} : { due: day(due) }), created: new Date(Date.now() - 9 * DAY).toISOString(), updated: new Date(Date.now() - age).toISOString() };
    put(taskFile(ws, n), `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n`);
  }
  put(path.join(ws, "content", "roadmaps", "payments-2027", "README.md"), "---\ntype: roadmap\ntitle: Payments 2027\n---\n", age);
  put(RETRIES(ws), `stream: retries
title: Retries and backoff
mission: missions/payouts-reliability
phases:
  - id: "1"
    title: Work
    items:
      - { id: a, title: Classify bank timeouts, status: done, task: ATLAS-131 }
      - { id: b, title: Log bank response codes, status: done, task: ATLAS-133 }
      - { id: c, title: Alert on payout failures, status: done }
      - { id: d, title: Timeout dashboard, status: done }
      - { id: e, title: Retry failed payouts after bank timeout, status: doing, task: ATLAS-142 }
      - { id: f, title: Choose the retry window, status: waiting }
      - { id: g, title: Backoff limits per bank, task: ATLAS-150, blocked_by: [f] }
      - { id: h, title: Retry report for finance, task: ATLAS-171 }
      - { id: i, title: Remove manual retry script, status: todo }
`, age);

  ask(ws, "Q-0000000001", "Should failed payouts retry at once or on the next business day?", 142, 5 * HOUR);
  works(ws, "agent-0001", 142, 12 * 60_000);
}

/** A question of a task. */
export const ask = (ws, id, question, n, age) =>
  put(path.join(ws, ".dodd", "decisions", `${id}.json`), JSON.stringify({ id, question, options: ["At once", "Next business day"], allow_other: true, asked_by: { kind: "task", ref: `ATLAS-${n}` }, task_id: taskId(n), created: new Date(Date.now() - age).toISOString() }));
export const withdraw = (ws, id) => fs.rmSync(path.join(ws, ".dodd", "decisions", `${id}.json`), { force: true });

/** An agent that works on a task since `age` ms. */
export const works = (ws, session, n, age) =>
  put(path.join(ws, ".dodd", "presence", `${session}.json`), JSON.stringify({ session, harness: "claude-code", task: `ATLAS-${n}`, branch: "feat/retries", startedAt: new Date(Date.now() - age).toISOString(), lastSeen: new Date().toISOString(), lastEvent: "tool" }));
