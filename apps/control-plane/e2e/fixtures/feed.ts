// A made-up workspace with every kind of event of the Feed (frame 0057), for e2e/specs/33-feed.spec.mjs.
//   node --import tsx e2e/fixtures/feed.ts <workspace> <claude home> <minutes east of UTC> [busy]
// "busy": a day on top of it with 40 agents' sessions, and with a job that runs every minute and fails for a while.
import fs from "node:fs";
import path from "node:path";

const [ws, claude, offset, busy] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4]), process.argv[5] === "busy"];
const DAY = 86_400_000;
const midnight = Math.floor((Date.now() + offset * 60_000) / DAY) * DAY - offset * 60_000;
/** "11:48" of a day in the workspace's zone. */
const clock = (minutes: number) => [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, "0")).join(":");
const at = (daysAgo: number, clock: string) => new Date(midnight - daysAgo * DAY + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * 60_000).toISOString();
/** The calendar day so many days from today, in the workspace's zone. */
const day = (ahead: number) => new Date(midnight + offset * 60_000 + ahead * DAY).toISOString().slice(0, 10);
const put = (rel: string, text: string | object) => {
  const file = path.resolve(ws, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text));
};
const md = (fields: Record<string, unknown>) => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join("\n")}\n---\n\nMade up.\n`;

void (async () => {
  put("dodd.config.yaml", "moduleRoots: [modules]\nidentity:\n  name: Avery Lane\n");
  for (const key of ["ATLAS", "NOVA", "ORBIT"]) put(`content/projects/${key.toLowerCase()}/project.yaml`, `version: 1\nkey: ${key}\nname: ${key}\n`);
  const task = (id: string, key: string, title: string, status = "todo") => put(`content/tasks/${id}-task.md`, md({ id, key, title, status, owner: "me", project: key.split("-")[0], created: at(9, "08:00"), updated: at(0, "08:00") }));
  task("T-0001", "ATLAS-139", "Duplicate refund on retry", "done");
  task("T-0002", "NOVA-88", "Rate table for the new year");
  task("T-0003", "ORBIT-44", "Dead-letter replay backoff");
  put("content/missions/2026-12-01-refund-flow/README.md", md({ type: "mission", title: "Refund flow cleanup", status: "active", project: "ATLAS" }));
  put("content/roadmaps/payments-2027/README.md", md({ type: "roadmap", title: "Payments 2027" }));
  put("content/roadmaps/payments-2027/streams/core.yaml", 'stream: core\ntitle: Core\nphases:\n  - id: "1"\n    title: Build\n    items:\n      - { id: S-1, title: Retry payouts, status: done }\n');
  put("content/inbox/nova-review.md", md({ title: "Talking points for the NOVA checkout review", type: "inbox", captured: at(1, "16:10") }));
  const question = { id: "Q-nova0001", question: "Ship the NOVA rate table before or after the freeze?", options: ["Before", "After"], allow_other: true, asked_by: { kind: "task", ref: "T-0002" }, task_id: "T-0002", created: at(0, "10:30"), answer: { choice: "After", at: at(0, "11:02") } };
  put(`.dodd/decisions/${question.id}.json`, question);
  put(".dodd/updates/history/a.json", { schema: 1, source: "updater", attempt: "a1", state: "updated", startedAt: at(0, "08:38"), at: at(0, "08:40"), what: ["core 0.60.0 -> 0.61.0"] });
  const transcript = (session: string, minute: number, ...said: string[]) =>
    put(path.join(claude, "projects", "atlas", `${session}.jsonl`), said.map((content, i) => JSON.stringify({ type: "user", sessionId: session, cwd: ws, timestamp: at(0, clock(minute + i)), message: { role: "user", content } })).join("\n") + "\n");
  transcript("c1a0de00-0000-4000-8000-000000000001", 9 * 60 + 12, "Retry payouts after bank timeout", "Go on, please");

  const lines: object[] = [
    { at: at(0, "11:48"), kind: "task.status", ref: "T-0001", title: "ATLAS-139 Duplicate refund on retry", detail: "doing -> done", actor: "claude", via: "mcp" },
    { at: at(0, "11:02"), kind: "decision.answered", ref: question.id, title: question.question, detail: "After", actor: "dashboard", via: "page" },
    { at: at(1, "18:30"), kind: "roadmap.step", ref: "payments-2027#core", title: "Retry payouts", detail: "doing -> done", href: "/roadmaps/payments-2027#stream-core", actor: "codex", via: "mcp" },
    { at: at(1, "16:10"), kind: "inbox.captured", ref: "inbox/nova-review.md", title: "Talking points for the NOVA checkout review", detail: "capture", actor: "dashboard", via: "page" },
    { at: at(1, "15:05"), kind: "mission.status", ref: "2026-12-01-refund-flow", title: "Refund flow cleanup", detail: "draft -> active", actor: "claude", via: "mcp" },
    { at: at(1, "14:05"), kind: "review.approved", ref: "lesson:confirm-webhook-signatures", title: "Confirm webhook signatures", detail: "approved", actor: "dashboard", via: "page" },
    { at: at(1, "11:20"), kind: "task.edited", ref: "T-0002", title: "NOVA-88 Rate table for the new year", detail: "due", due: { from: day(1), to: day(2) }, actor: "dashboard", via: "page" },
    { at: at(2, "09:30"), kind: "task.deleted", ref: "T-0099", title: "ORBIT-12 Old retry flag", detail: "moved to the trash", href: "/tasks/settings#trash", actor: "cli" },
  ];
  // Older ones, three a day. Until five days ago the log did not say how a line came in.
  for (let i = 0; i < 120; i++) {
    const day = 3 + Math.floor(i / 3);
    const n = 1 + (i % 3);
    lines.push({ at: at(day, `1${3 - (i % 3)}:00`), kind: "task.edited", ref: `T-000${n}`, title: ["ATLAS-139 Duplicate refund on retry", "NOVA-88 Rate table for the new year", "ORBIT-44 Dead-letter replay backoff"][n - 1], detail: "notes", ...(day > 5 ? { actor: "dashboard" } : { actor: "claude", via: "mcp" }) });
  }
  if (busy) {
    // What the hook writes when a session starts. Most have no transcript here; six have, two of those too short for the agents' list, and one has a log.
    const started = (n: number) => `${String(41654000 + n)}-0000-4000-8000-000000000001`;
    for (let n = 1; n <= 40; n++) lines.push({ at: at(0, clock(7 * 60 + n * 10)), kind: "session.started", ref: started(n), title: `Session ${started(n).slice(0, 8)} started (claude-code) in avery/atlas`, actor: "hook" });
    for (const [n, title] of [[6, "Reconcile the ledger with the bank's file of yesterday"], [18, "Write the runbook for the NOVA rate table"], [27, "Find out why the refund mail is sent twice"], [38, "Check the webhook signatures of the sandbox"]] as const) transcript(started(n), 7 * 60 + n * 10, title);
    for (const [n, title] of [[31, "Fix the flaky test"], [39, "Rename the flag"]] as const) transcript(started(n), 7 * 60 + n * 10, title);
    put("content/missions/2026-12-01-refund-flow/sessions/2026-12-20-payout-limits/summary.md", `---\nschema: 3\nsession_id: ${started(35)}\n---\n\n# Payout limits for new shops\n\nMade up.\n`);
    // As older versions wrote them: the name of the folder, the id of the task, and a comment as it was typed, cut at 140.
    lines.push({ at: at(0, "13:35"), kind: "mission.status", ref: "2026-12-01-refund-flow", title: "2026-12-01-refund-flow", detail: "active -> on-hold", actor: "claude", via: "mcp" });
    lines.push({ at: at(0, "13:25"), kind: "task.status", ref: "T-0003", title: "T-0003 Dead-letter replay backoff", detail: "doing -> waiting", actor: "dashboard", via: "page" });
    lines.push({ at: at(0, "13:15"), kind: "task.comment", ref: "T-0002", title: "T-0002 Rate table for the new year", detail: `codex: ${"**Rates checked:** the `rates.csv` of the new year has *two* rows for the same country, and the second one wins without a word in the log of the import job".slice(0, 140)}`, actor: "codex" });
    lines.push({ at: at(0, "13:05"), kind: "decision.answered", ref: question.id, title: question.question, detail: "After", outcome: "answered", actor: "dashboard", via: "page" });
  }
  const months = Map.groupBy((lines as { at: string }[]).sort((a, b) => a.at.localeCompare(b.at)), (l) => l.at.slice(0, 7));
  for (const [month, of] of months) put(`.dodd/activity/${month}.jsonl`, of.map((l) => JSON.stringify(l)).join("\n") + "\n");

  put("modules/atlas-ops/dodd.module.yaml", "name: atlas-ops\ndescription: Made-up jobs.\n");
  const { openRunStore } = await import("../../../../packages/run-state/src/store.ts");
  fs.mkdirSync(path.join(ws, ".dodd", "jobs"), { recursive: true });
  const runs = openRunStore(path.join(ws, ".dodd", "jobs", "run-state.db"));
  const config = (name: string, clock: string) => {
    put(`modules/atlas-ops/jobs/${name}/config.yaml`, `name: ${name}\ndescription: Made up.\nfrequency: daily\ntime: "${clock}"\ntimezone: UTC\ndisplay: { name: ${name}, label: OPS, color: "#22d3ee" }\nrunner: node\nexec: { command: node, args: [run.mjs], base: job }\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutputs: [.dodd/cache/atlas-ops/${name}.json]\n`);
    put(`modules/atlas-ops/jobs/${name}/run.mjs`, "");
  };
  const ran = (name: string, clock: string, error: string | null = null) => {
    const id = runs.startRun({ jobName: name, trigger: "cron", startedAt: at(0, clock), scheduledAt: at(0, clock) });
    runs.finishRun(id, { status: error ? "failed" : "success", exitCode: error ? 1 : 0, durationMs: 4000, endedAt: at(0, clock), costUsd: 0, error });
  };
  for (const [name, clock, error] of [["daily-brief", "07:00", null], ["ledger-check", "03:00", "The report folder can't be read"], ["backup-nightly", "02:00", null]] as const) {
    config(name, clock);
    ran(name, clock, error);
  }
  if (busy) {
    config("queue-poll", "00:00");
    // Every minute until 13:58. From 13:00 on it fails, but for one good run at 13:20, and once in another way.
    for (let minute = 0; minute < 13 * 60 + 59; minute++) ran("queue-poll", clock(minute), minute < 13 * 60 || minute === 13 * 60 + 20 ? null : minute === 13 * 60 + 40 ? "The queue answered 503" : "exit 1\nat poll.mjs:12");
  }
  runs.close();
  process.stdout.write("ok\n");
})();
