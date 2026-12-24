// A made-up workspace for Overview (e2e/specs/36-overview.spec.mjs): projects, decisions, tasks over two weeks, a roadmap with dates,
// a day of job runs, packs, a backup and an activity log. Every time is relative to now.
//   node --import tsx e2e/fixtures/overview-workspace.ts <dir> [quiet]      quiet: nothing is due, waits or failed
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [dir, mode] = process.argv.slice(2);
if (!dir || (fs.existsSync(dir) && fs.readdirSync(dir).length)) throw new Error("usage: overview-workspace.ts <a new folder> [quiet]");
const root = path.resolve(dir), quiet = mode === "quiet";
const HOUR = 3_600_000, now = Date.now();
const ago = (hours: number) => new Date(now - hours * HOUR).toISOString();
const day = (n: number) => new Date(now + n * 24 * HOUR).toLocaleDateString("sv");
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof text === "string" ? text : JSON.stringify(text));
};

const JOBS = { "nightly-review": "Nightly review", "inbox-digest": "Inbox digest", "link-check": "Link check", "usage-report": "Usage report" };
const PACKS = ["core-payments", "webhook-router", "audit-ledger"];
// The servers of the browser suite start no job. In the quiet workspace none is on, also none of the core, so nothing is missing there.
const CORE_JOBS = ["lessons-intake", "maintenance-review", "proposals-intake", "release-check"];
put("dodd.config.yaml", `moduleRoots: [mods, ${PACKS.map((p) => `packs/${p}/modules`).join(", ")}]\njobs:\n${[...Object.keys(JOBS), ...(quiet ? CORE_JOBS : [])].map((j) => `  ${j}: { enabled: ${!quiet} }\n`).join("")}`);
put("mods/made-up/dodd.module.yaml", "name: made-up\n");
for (const [job, name] of Object.entries(JOBS)) {
  put(`mods/made-up/jobs/${job}/config.yaml`, `name: ${job}\ndescription: Made up.\nfrequency: daily\ntime: "03:00"\ntimezone: UTC\ndisplay: { name: ${name}, label: J, color: "#22d3ee" }\nrunner: node\nexec: { command: node, args: [run.mjs], base: job }\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutput: ops-runs/x.md\n`);
  put(`mods/made-up/jobs/${job}/run.mjs`, "");
}
for (const pack of PACKS) {
  put(`packs/${pack}/package.json`, { name: pack, version: "1.4.0" });
  put(`packs/${pack}/dodd.pack.yaml`, `id: ${pack}\nlabel: ${pack}\n`);
  put(`packs/${pack}/modules/${pack}-feed/dodd.module.yaml`, `name: ${pack}-feed\n`);
  for (const args of [["init", "-q"], ["commit", "-q", "--allow-empty", "-m", "Release"], ["tag", "v1.4.0"]]) {
    const { status } = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=fixture", ...args], { cwd: path.join(root, "packs", pack) });
    if (status) throw new Error(`git ${args[0]} failed`);
  }
}

const PROJECTS: Record<string, string> = {
  ATLAS: "Payments platform", ORBIT: "Webhook delivery", NOVA: "Invoice tax engine", HELIX: "Session memory index", PULSE: "Audit log retention", VERGE: "Key rotation schedule",
  KITE: "Sandbox snapshots", MOSS: "Docs site", LUMEN: "Search index", CORAL: "Billing exports",
};
put("content/tasks/settings.yaml", `projects:\n${Object.entries(PROJECTS).map(([key, name]) => `  - { key: ${key}, name: ${name} }\n`).join("")}`);
let last = 0;
const numbers: Record<string, number> = {};
const task = (project: string, title: string, f: { due?: number; status?: string; owner?: string; created?: number; done?: number } = {}) => {
  const id = `T-${String(++last).padStart(4, "0")}`, key = `${project}-${(numbers[project] = (numbers[project] ?? 0) + 1)}`;
  const { due, status = f.done === undefined ? "todo" : "done", owner = "me", created = 400, done } = f;
  put(`content/tasks/${id}-task.md`, `---\nid: ${id}\nkey: ${key}\ntitle: "${title}"\nstatus: ${status}\nowner: ${owner}\nproject: ${project}\n${due === undefined ? "" : `due: ${day(due)}\n`}created: ${ago(created)}\nupdated: ${ago(done ?? Math.min(created, 3 + last))}\n${done === undefined ? "" : `done_at: ${ago(done)}\n`}---\n`);
  return { id, key, title };
};
// Two weeks of opened and closed.
[4, 5, 3, 7, 5, 7, 3, 5, 6, 4, 6, 2, 4].forEach((n, i) => { for (let k = 0; k < n; k++) task(Object.keys(PROJECTS)[k % 4 + 6]!, `Finished piece ${i + 1}.${k + 1}`, { created: (13 - i) * 24, done: Math.max(5, (12 - i) * 24 + (k % 3) * 24 - 24) }); });

const closed = [["ATLAS", "Tax rounding on refunds"], ["ORBIT", "Webhook retry after a timeout"], ["NOVA", "Currency field on drafts"], ["HELIX", "Shard health check"]].map(([p, title], i) => task(p!, title!, { owner: "ai", created: 60, done: 2 + i * 3 }));
let asker = "";
if (!quiet) {
  const late = task("ATLAS", "Rotate the payout keys", { due: -6 });
  asker = late.id;
  task("ORBIT", "Replay the failed deliveries", { due: -3 });
  task("NOVA", "Check the rounding rules", { due: -1, owner: "ai" });
  for (const [project, title, owner] of [["ATLAS", "Reconcile the ledger", "ai"], ["ATLAS", "Send the settlement file"], ["ORBIT", "Raise the retry limit", "ai"], ["ORBIT", "Read the delivery report"], ["NOVA", "Approve the new rates"]] as const) task(project, title, { due: 0, owner });
  for (const [project, title, due, status, owner] of [
    ["ATLAS", "Retry failed payout webhooks across regional gateways", 1, "doing"], ["NOVA", "Verify VAT threshold rules for digital invoices", 1, "todo", "ai"], ["HELIX", "Re-index embedding shards after the retention purge", 3, "todo", "ai"],
    ["VERGE", "Rotate signing keys for outbound webhook workers", 4, "waiting"], ["KITE", "Trim sandbox snapshots older than 14 days", 5, "todo", "ai"], ["ORBIT", "Move the delivery queue", 6, "blocked"], ["ATLAS", "Close the month", 7, "todo"],
    ["PULSE", "Compare the cold-tier costs", 2, "todo", "ai"], ["NOVA", "Update the invoice footer", 5, "doing"], ["ATLAS", "Too far away to show", 9, "todo"],
  ] as const) task(project, title, { due, status, owner, created: 20 + last });
  for (let i = 0; i < 5; i++) task("ATLAS", `Open piece ${i + 1}`);
  for (const [i, [project, question]] of ([["ATLAS", "Which gateway goes first?"], ["HELIX", "Keep the old index for a month?"], ["PULSE", "Seven years or ten?"], ["VERGE", "Rotate on Friday?"]] as const).entries()) {
    const { id } = task(project, `Decide: ${question.slice(0, -1).toLowerCase()}`);
    put(`.dodd/decisions/Q-overview${i}.json`, { id: `Q-overview${i}`, question, options: ["Yes", "No"], allow_other: true, asked_by: { kind: "task", ref: id }, task_id: id, created: ago(5 + i * 20) });
  }
  put("content/roadmaps/payments/roadmap.yaml", "title: Payments next year\nstatus: active\nproject: ATLAS\n");
  put("content/roadmaps/payments/streams/core.yaml", `stream: core\ntitle: Core\nphases:\n  - id: "1"\n    title: Settle\n    items:\n      - { step: "1.1", title: Multi-currency settlement cutover, status: doing, due: "${day(2)}" }\n      - { step: "1.2", title: Ledger sync, status: done, note: "Proof: two days compared" }\n`);
}

const log = (hours: number, event: object, who: object = { actor: "claude", via: "mcp" }) => {
  const file = path.join(root, `.dodd/activity/${ago(hours).slice(0, 7)}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: ago(hours), ...who, ...event })}\n`);
};
if (!quiet) {
  closed.forEach((t, i) => log(2 + i * 3, { kind: "task.status", ref: t.id, title: `${t.key} ${t.title}`, detail: "doing -> done" }));
  for (const [i, title] of ["Ledger sync", "Vector shards", "Retention tiers", "Signed deliveries", "Rate limits", "Refund ledger"].entries()) log(4 + i * 2, { kind: "roadmap.step", ref: "payments#core", title, detail: "doing -> done", href: "/roadmaps/payments#stream-core" });
  for (const [i, slug] of ["sandbox-fixtures", "key-rotation-audit", "queue-drill"].entries()) {
    const title = `${slug[0]!.toUpperCase()}${slug.slice(1).replaceAll("-", " ")}`;
    put(`content/missions/2026-12-0${i + 1}-${slug}/README.md`, `---\ntype: mission\ntitle: ${title}\nstatus: complete\nproject: ${["KITE", "VERGE", "ORBIT"][i]}\n---\n\n# ${title}\n`);
    log(6 + i * 5, { kind: "mission.status", ref: `2026-12-0${i + 1}-${slug}`, title, detail: "active -> complete" });
  }
  put(".dodd/updates/history/one.json", { schema: 1, source: "updater", state: "updated", attempt: "a1", at: ago(1), what: ["core 1.8.0 -> 1.9.0"] });
}
put(".dodd/state-backup.json", { schema: "dodd.state-backup-record/1", partials: [], last: { dest: "elsewhere", finishedAt: ago(6), files: 12 } });

void (async () => {
  process.env.DODD_HOME = root;
  const { openJobsService } = await import("@dodd/jobs");
  const { store } = openJobsService();
  const ran = (jobName: string, hours: number, status: "success" | "failed", more: object = {}) => store.finishRun(store.startRun({ jobName, trigger: "cron", startedAt: ago(hours) }), { status, endedAt: ago(hours - 0.05), ...more });
  for (let i = 0; i < 45; i++) {
    if (!quiet && i === 28) ran("link-check", 9.7, "failed", { error: "exit 1" }); // the next one is well again
    ran(["inbox-digest", "link-check"][i % 2]!, 23.5 - i / 2, "success");
  }
  if (!quiet) {
    ran("usage-report", 5, "success", { degraded: true, deniedTools: ["WebFetch"] });
    ran("nightly-review", 3, "failed", { error: "exit 1" });
  }
  store.close();
  process.exit(0);
})();
