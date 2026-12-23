// A made-up workspace with every kind of event of the Feed (frame 0057), for e2e/specs/33-feed.spec.mjs.
//   node --import tsx e2e/fixtures/feed.ts <workspace> <claude home> <minutes east of UTC>
import fs from "node:fs";
import path from "node:path";

const [ws, claude, offset] = [process.argv[2]!, process.argv[3]!, Number(process.argv[4])];
const DAY = 86_400_000;
const midnight = Math.floor((Date.now() + offset * 60_000) / DAY) * DAY - offset * 60_000;
/** "11:48" of a day in the workspace's zone. */
const at = (daysAgo: number, clock: string) => new Date(midnight - daysAgo * DAY + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))) * 60_000).toISOString();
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
  const session = "c1a0de00-0000-4000-8000-000000000001";
  put(path.join(claude, "projects", "atlas", `${session}.jsonl`), ["Retry payouts after bank timeout", "Go on, please"].map((content, i) => JSON.stringify({ type: "user", sessionId: session, cwd: ws, timestamp: at(0, `09:1${2 + i}`), message: { role: "user", content } })).join("\n") + "\n");

  const lines: object[] = [
    { at: at(0, "11:48"), kind: "task.status", ref: "T-0001", title: "ATLAS-139 Duplicate refund on retry", detail: "doing -> done", actor: "claude", via: "mcp" },
    { at: at(0, "11:02"), kind: "decision.answered", ref: question.id, title: question.question, detail: "After", actor: "dashboard", via: "page" },
    { at: at(1, "18:30"), kind: "roadmap.step", ref: "payments-2027#core", title: "Retry payouts", detail: "doing -> done", href: "/roadmaps/payments-2027#stream-core", actor: "codex", via: "mcp" },
    { at: at(1, "16:10"), kind: "inbox.captured", ref: "inbox/nova-review.md", title: "Talking points for the NOVA checkout review", detail: "capture", actor: "dashboard", via: "page" },
    { at: at(1, "15:05"), kind: "mission.status", ref: "2026-12-01-refund-flow", title: "Refund flow cleanup", detail: "draft -> active", actor: "claude", via: "mcp" },
    { at: at(1, "14:05"), kind: "review.approved", ref: "lesson:confirm-webhook-signatures", title: "Confirm webhook signatures", detail: "approved", actor: "dashboard", via: "page" },
    { at: at(1, "11:20"), kind: "task.edited", ref: "T-0002", title: "NOVA-88 Rate table for the new year", detail: "due", actor: "dashboard", via: "page" },
    { at: at(2, "09:30"), kind: "task.deleted", ref: "T-0099", title: "ORBIT-12 Old retry flag", detail: "moved to the trash", href: "/tasks/settings#trash", actor: "cli" },
  ];
  // Older ones, three a day. Until five days ago the log did not say how a line came in.
  for (let i = 0; i < 120; i++) {
    const day = 3 + Math.floor(i / 3);
    const n = 1 + (i % 3);
    lines.push({ at: at(day, `1${3 - (i % 3)}:00`), kind: "task.edited", ref: `T-000${n}`, title: ["ATLAS-139 Duplicate refund on retry", "NOVA-88 Rate table for the new year", "ORBIT-44 Dead-letter replay backoff"][n - 1], detail: "notes", ...(day > 5 ? { actor: "dashboard" } : { actor: "claude", via: "mcp" }) });
  }
  const months = Map.groupBy((lines as { at: string }[]).sort((a, b) => a.at.localeCompare(b.at)), (l) => l.at.slice(0, 7));
  for (const [month, of] of months) put(`.dodd/activity/${month}.jsonl`, of.map((l) => JSON.stringify(l)).join("\n") + "\n");

  put("modules/atlas-ops/dodd.module.yaml", "name: atlas-ops\ndescription: Made-up jobs.\n");
  const { openRunStore } = await import("../../../../packages/run-state/src/store.ts");
  fs.mkdirSync(path.join(ws, ".dodd", "jobs"), { recursive: true });
  const runs = openRunStore(path.join(ws, ".dodd", "jobs", "run-state.db"));
  for (const [name, clock, status] of [["daily-brief", "07:00", "success"], ["ledger-check", "03:00", "failed"], ["backup-nightly", "02:00", "success"]] as const) {
    put(`modules/atlas-ops/jobs/${name}/config.yaml`, `name: ${name}\ndescription: Made up.\nfrequency: daily\ntime: "${clock}"\ntimezone: UTC\ndisplay: { name: ${name}, label: OPS, color: "#22d3ee" }\nrunner: node\nexec: { command: node, args: [run.mjs], base: job }\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutputs: [.dodd/cache/atlas-ops/${name}.json]\n`);
    put(`modules/atlas-ops/jobs/${name}/run.mjs`, "");
    const id = runs.startRun({ jobName: name, trigger: "cron", startedAt: at(0, clock), scheduledAt: at(0, clock) });
    runs.finishRun(id, { status, exitCode: status === "failed" ? 1 : 0, durationMs: 4000, endedAt: at(0, clock), costUsd: 0, error: status === "failed" ? "The report folder can't be read" : null });
  }
  runs.close();
  process.stdout.write("ok\n");
})();
