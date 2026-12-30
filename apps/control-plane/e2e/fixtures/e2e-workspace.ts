// The end-to-end suite's workspace generator: one coherent, realistic Dodd workspace ("full") or an
// empty one ("empty"). The full one has what the flow cases need: 3 projects and 16 tasks, owner
// questions (two with long answer options), 15 inbox notes, missions, roadmaps, lessons, knowledge
// updates, activation groups, Claude and Codex sessions, a pack with inbound sources and a page,
// job run history (a healthy job, a failing streak, a degraded run, a manual run, a job that never
// ran) with log files, and a project with long Windows working-directory paths.
// "lab" is a big and uneven one for looking at pages (lab-size.mjs); no test run builds it unasked.
// Every date is relative to E2E_NOW (an ISO time; default: now), so relative labels such as
// "due Friday" or "2d ago" mean the same on every run.
// Run from apps/control-plane:  node --import tsx e2e/fixtures/e2e-workspace.ts <full|empty|lab> <dir>
// Writes files only (and sessions homes beside <dir>); prints one JSON line with the env it needs. It deletes
// <dir> first, but only when it is empty or carries the marker file an earlier run wrote.
// lab takes names of scenarios after <dir>: job-fails, step-drifts, proposal-stale, release-waits, task-overdue, pack-breaks.
// The runner's optional examples mode instead requires an unused read-only run folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeRules } from "./core-rules.mjs";

const [mode, rawDir, ...scenarios] = process.argv.slice(2);
if (!["full", "empty", "examples", "lab"].includes(mode) || !rawDir || (scenarios.length && mode !== "lab")) throw new Error("usage: e2e-workspace.ts <full|empty|examples|lab> <dir> [<scenario of lab>...]");
const root = path.resolve(rawDir);
const examples = mode === "examples";
if (examples) {
  // --serve-only --examples is create-only. Never reset a target supplied by
  // the caller, even if it happens to contain the normal fixture marker.
  const parent = path.dirname(root);
  const base = path.join(fs.realpathSync.native(os.tmpdir()), "dodd-e2e");
  if (!path.isAbsolute(rawDir) || path.dirname(path.dirname(parent)) !== base ||
      !/^\d{14}-\d+$/.test(path.basename(path.dirname(parent))) || path.basename(parent) !== "ro" ||
      fs.realpathSync.native(parent) !== parent || fs.readdirSync(parent).length !== 0) {
    throw new Error("examples require a new read-only run directory");
  }
}
// The generator replaces its own output and nothing else: a folder that has content but no marker file is
// someone's, and is left alone.
const MARKER = ".e2e-workspace";
const clear = (dir: string) => {
  if (examples) {
    fs.mkdirSync(dir); // exclusive, including the sibling session homes
    fs.writeFileSync(path.join(dir, MARKER), "disposable examples\n", { flag: "wx" });
    return;
  }
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, MARKER))) throw new Error(`refusing to delete ${dir}: it is not empty and was not made by this generator (no ${MARKER} file)`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, MARKER), "made by apps/control-plane/e2e/fixtures/e2e-workspace.ts\n");
};
process.env.DODD_HOME = root;
const put = (rel: string, text: string | Buffer) => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const NOW = new Date(process.env.E2E_NOW ?? Date.now());
const day = (offset: number, hour = 9, min = 12) => new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), NOW.getUTCDate() + offset, hour, min));
const iso = (daysAgo: number, hour = 9, min = 12) => day(-daysAgo, hour, min).toISOString();
const ymd = (daysAhead: number) => day(daysAhead).toISOString().slice(0, 10);

void (async () => {
  // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
  const lab = mode === "lab" ? await import("./lab-size.mjs") : undefined;
  // A mistyped name leaves the workspace of an earlier run as it is.
  const unknown = scenarios.filter((name) => !lab?.NAMES.includes(name));
  if (unknown.length) throw new Error(`no scenario called ${unknown.join(", ")}. There are ${lab?.NAMES.join(", ")}`);
  clear(root);
  (globalThis as { React?: unknown }).React = await import("react");
  fs.mkdirSync(path.join(root, ".dodd"), { recursive: true });
  fs.mkdirSync(path.join(root, "content"), { recursive: true });

  if (mode === "empty") {
    put("dodd.config.yaml", "moduleRoots: []\nidentity:\n  name: Empty Owner\n");
    console.log(JSON.stringify({ root }));
    return;
  }
  if (lab) {
    const homes = path.join(root, "..", path.basename(root) + "-homes");
    clear(homes);
    const env = await lab.writeLabSize(root, homes, NOW.getTime());
    for (const name of new Set(scenarios)) await lab.scenario(name, root, NOW.getTime());
    console.log(JSON.stringify({ root, ...env }));
    return;
  }

  // ---- the pack (inbound sources, a snapshot page) ------------------------------------------------------
  const { installContractPack } = (await import("../../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs")) as unknown as {
    installContractPack: (p: string) => { ws: string; packDir: string; moduleDir: string; cleanup: () => void };
  };
  const tmpPack = installContractPack("dodd-fx-pack-");
  fs.cpSync(tmpPack.packDir, path.join(root, "packs", "fx-notes-pack"), { recursive: true });
  tmpPack.cleanup();
  const modDir = path.join(root, "packs", "fx-notes-pack", "modules", "fx-notes");
  fs.writeFileSync(path.join(modDir, "dodd.module.yaml"), `name: fx-notes
description: Review requests and release alerts for the fixture pack.
dashboardProvider: { version: 1, entry: dist/provider.cjs }
dashboardStartup: { version: 1, entry: dist/startup.cjs }
contributes:
  inbound:
    - { id: fx-reviews, label: Review requests, reader: rows-file, renderer: provider, cache: fx-reviews.json, producer: notes-digest }
    - { id: fx-alerts, label: Release alerts, reader: rows-file, renderer: provider, cache: fx-alerts.json, producer: notes-digest }
  pages:
    - { id: notes, label: Notes, snapshot: true, today: true }
    - { id: charts, label: Charts, snapshot: true }
  services:
    - { id: notes-sync, label: Notes sync, start: "node {{module}}/dist/service.mjs" }
`);
  fs.writeFileSync(path.join(modDir, "dist", "provider.cjs"), `exports.version = 1;
exports.createDashboardProvider = () => ({
  readSource: async () => ({ rows: [], cached: false }),
  cachedSource: () => null,
  presentRows: (id, source) => {
    const items = {};
    const rows = source.rows || [];
    for (const r of rows) {
      const m = r.meta || {};
      items[r.key] = {
        group: m.group || "Open", sort: r.age_iso || "",
        filters: [""].concat(r.decision ? ["decision"] : []),
        cells: [
          [{ text: r.title || r.key, kind: m.url ? "link" : "text", href: m.url }],
          [{ text: m.repo || "", kind: "text" }],
          [{ text: m.state || "open", kind: "chip", tone: m.tone }],
          [{ text: r.age_iso || "", kind: "age" }],
        ],
        detail: { title: r.title || r.key, meta: (m.repo || "") + " · " + (m.author || ""), facts: [{ label: "State", cells: [{ text: m.state || "open", kind: "chip", tone: m.tone }] }], blocks: [{ heading: "Summary", text: m.body || "No further detail." }] },
      };
    }
    return { rows, cached: true, pastCount: 0, table: { version: 1, ...(id === "fx-reviews" ? { note: "At most 50 requests are read." } : {}), columns: [{ header: "Title", fill: true }, { header: "Repository", mono: true }, { header: "State" }, { header: "Age" }], filters: [{ id: "", label: "All" }, { id: "decision", label: "Needs decision" }], empty: "Nothing waiting.", items } };
  },
});
`);
  const age = (d: number) => `${d}d`;
  const row = (key: string, title: string, d: number, meta: Record<string, unknown>, decision?: unknown) => ({ key, type: "item", title, age_iso: iso(d), age: age(d), meta, ...(decision ? { decision } : {}) });
  fs.mkdirSync(path.join(root, ".dodd", "cache"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dodd", "cache", "fx-reviews.json"), JSON.stringify({ fetchedAt: iso(0, 7), rows: [
    row("pr-412", "Move the nightly export job to the new storage account and verify every archive checksum", 1, { repo: "acme/atlas-core", state: "review requested", author: "mira", tone: "warn", body: "Touches the export job, the storage client and the retention policy.", group: "Needs review" }, { kind: "pr-review", label: "Review this PR" }),
    row("pr-409", "Add BTC and ETH price tiles to the Overview", 2, { repo: "acme/atlas-core", state: "approved", author: "sam", tone: "ok", group: "Ready" }),
    row("pr-398", "Rotate the deploy token without downtime", 4, { repo: "acme/atlas-infra", state: "changes requested", author: "lena", tone: "danger", group: "Needs review" }),
    row("pr-391", "Split the long Atlas README into a guide and a reference page", 6, { repo: "acme/atlas-core", state: "draft", author: "mira", group: "Draft" }),
    row("pr-388", "Orbit: fix the crash on cold start when the offline cache is empty", 7, { repo: "acme/orbit-app", state: "review requested", author: "ivan", tone: "warn", group: "Needs review" }),
  ] }));
  fs.writeFileSync(path.join(root, ".dodd", "cache", "fx-alerts.json"), JSON.stringify({ fetchedAt: iso(0, 6), rows: [
    row("al-1", "Staging deploy of Atlas 3.14 is waiting for approval", 0, { repo: "acme/atlas-infra", state: "waiting", tone: "warn", group: "Today" }),
    row("al-2", "Orbit 2.8.1 release candidate passed the smoke suite", 1, { repo: "acme/orbit-app", state: "passed", tone: "ok", group: "Today" }),
  ] }));
  fs.mkdirSync(path.join(root, ".dodd", "cache", "pack-pages", "fx-notes"), { recursive: true });
  fs.writeFileSync(path.join(root, ".dodd", "cache", "pack-pages", "fx-notes", "notes.json"), JSON.stringify({
    html: "<style>body{font-family:sans-serif}</style><h2>Notes digest</h2><p>Three notes were summarised overnight.</p><ul><li>Atlas export checksum plan</li><li>Orbit offline cache</li><li>Ledger audit trail</li></ul>", summary: "3 notes summarised overnight",
  }));
  put(".dodd/machine.yaml", "version: 1\n");
  writeRules(root);
  put("dodd.config.yaml", "moduleRoots: [packs/fx-notes-pack/modules]\nidentity:\n  name: Fixture Owner\njobs:\n  notes-digest: { enabled: true }\n");

  // ---- projects + tasks -----------------------------------------------------------------------------
  put(".gitignore", "/.dodd/\n**/_local/\n");
  put("content/projects/atlas/project.yaml", [
    "version: 1", "key: ATLAS", "name: Atlas reporting platform", "status: active", "kind: software",
    "purpose: The reporting platform behind the weekly operations review, its deploys and its price feeds.",
    "aliases: [atlas-reports]", "repos:", "  - { id: atlas-core, remote: acme/atlas-core }", "  - { id: atlas-infra, remote: acme/atlas-infra }",
    "branding: { accent: '#3d8bfd' }", "ui:", "  defaultTab: report", "  nav:", "    - { id: weekly, label: Weekly operations report, path: reports/weekly.html }",
    "  widgets:", "    - { id: open-incidents, label: Open incidents, source: { file: open-incidents.json }, refreshSec: 60 }", "    - { id: uptime, label: Uptime 30d, source: { file: uptime.json }, refreshSec: 60 }", "",
  ].join("\n"));
  const rows = Array.from({ length: 15 }, (_, i) => `<tr><td>Week ${i + 36}</td><td>${120 + i * 7}</td><td>${(98.1 + (i % 5) / 10).toFixed(1)}%</td><td>${i % 4 === 0 ? "Deploy paused for the database maintenance window" : "Normal"}</td></tr>`).join("\n");
  put("content/projects/atlas/reports/weekly.html", `<dodd-header title="Weekly operations report" eyebrow="Atlas" status="ok">Deploys, uptime and incidents for the last fifteen weeks, generated from the staging logs.</dodd-header>
<dodd-table sortable filter="Filter weeks"><table><thead><tr><th>Week</th><th>Deploys</th><th>Uptime</th><th>Note</th></tr></thead><tbody>
${rows}
</tbody></table></dodd-table>
<p>Open the related task: [[/tasks?task=T-0001|the deploy checklist]].</p>
`);
  put("content/projects/atlas/_local/widgets/open-incidents.json", JSON.stringify({ value: 3, label: "Open incidents", status: "warn", updatedAt: iso(0) }));
  put("content/projects/atlas/_local/widgets/uptime.json", JSON.stringify({ value: "99.94", unit: "%", label: "Uptime 30d", status: "ok", updatedAt: iso(0) }));
  put("content/projects/atlas/README.md", "---\ntype: project\nproject: ATLAS\n---\n\n# Atlas reporting platform\n\nThe guide for the weekly operations review, deploy checklists and the incident process.\n\n## Deploy checklist\n\n1. Freeze the schema.\n2. Run the dry run.\n3. Announce the window.\n");
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit mobile client\nstatus: active\nkind: software\npurpose: The iOS and Android client, release train and crash triage.\nbranding: { accent: '#e8836b' }\nrepos:\n  - { id: orbit-app, remote: acme/orbit-app }\n");
  put("content/projects/orbit/README.md", "---\ntype: project\nproject: ORBIT\n---\n\n# Orbit mobile client\n\nRelease train, crash triage and the offline cache design.\n");
  put("content/projects/ledger/project.yaml", "version: 1\nkey: LEDGER\nname: Ledger audit trail\nstatus: paused\nkind: research\npurpose: Household bookkeeping audit trail.\n");
  put("content/tasks/settings.yaml", "projects:\n  - { key: ATLAS, name: Atlas reporting platform }\n  - { key: ORBIT, name: Orbit mobile client }\n  - { key: LEDGER, name: Ledger audit trail }\n");
  put("project-context.yaml", [
    "version: 1", "sources:",
    "  - {id: atlas-guide, path: projects/atlas/README.md, owner: ATLAS}",
    "  - {id: orbit-guide, path: projects/orbit/README.md, owner: ORBIT}",
    "  - {id: export-notes, path: vault/learnings/export-checksums/README.md, owner: shared, sharedWith: [ATLAS, ORBIT]}", "",
  ].join("\n"));

  const { openTaskStore, askDecision, addComment } = await import("@dodd/tasks");
  const store = openTaskStore({ contentDir: path.join(root, "content"), stateDir: path.join(root, ".dodd") });
  const T: [string, string, string, string, number | null, string[], string][] = [
    ["todo", "ATLAS", "p1", "Reconcile the Q4 staging deploy checklist with the incident review from the October rollback", 2, ["ops", "deploy"], "me"],
    ["doing", "ATLAS", "p1", "Move the nightly export job to the new storage account and verify the checksums of every archive", 1, ["ops"], "ai"],
    ["todo", "ATLAS", "p2", "Write the runbook section for rotating the deploy token without downtime", 6, ["docs"], "me"],
    ["waiting", "ATLAS", "p2", "Confirm with the vendor whether the price feed keeps its current rate limit after January", null, ["vendor"], "me"],
    ["doing", "ATLAS", "p2", "Draft the migration notes for the Atlas reporting tables, including the renamed columns", 4, ["docs", "db"], "ai"],
    ["done", "ATLAS", "p2", "Replace the hand-written weekly summary with the generated report", null, ["reports"], "ai"],
    ["todo", "ORBIT", "p1", "Fix the crash on cold start when the offline cache is empty", -1, ["bug", "mobile"], "ai"],
    ["doing", "ORBIT", "p1", "Cut the 2.8.1 release candidate and run the smoke suite on both platforms", 0, ["release"], "me"],
    ["todo", "ORBIT", "p3", "Collect feedback on the new onboarding screens from the beta group", null, ["design"], "me"],
    ["done", "ORBIT", "p2", "Ship the hotfix for the currency rounding error in the monthly report", null, ["bug"], "ai"],
    ["waiting", "ORBIT", "p3", "Get sign-off on the dark theme colours for the report tables", null, ["design"], "me"],
    ["todo", "LEDGER", "p3", "Archive the 2025 statements that nobody opened this quarter", null, ["archive"], "me"],
    ["todo", "LEDGER", "p2", "Decide the retention period for imported bank statements", 9, ["policy"], "me"],
    ["done", "LEDGER", "p3", "Fix the broken link in the onboarding guide", null, ["docs"], "ai"],
    ["todo", "", "p2", "Reply to the vendor invoice question before the end of the month", 12, ["admin"], "me"],
    ["doing", "", "p2", "A task with a deliberately long title that keeps going well past what any sensible row could ever show on one line so that wrapping and truncation are exercised everywhere", 3, ["ops", "docs", "deploy", "review"], "ai"],
  ];
  const made = T.map(([status, project, priority, title, due, labels, owner], i) =>
    store.create({ title, status, priority, owner, labels, ...(project ? { project } : {}), ...(due !== null ? { due: ymd(due) } : {}) } as never, `Notes for task ${i + 1}.\n\n- First check the current state.\n- Then write down what changed.\n\n${"A long line of context that explains why this task matters and what finishing it unblocks. ".repeat(3)}\n`));
  try { addComment(path.join(root, ".dodd"), { task: made[0].id, author: { kind: "human", name: "Fixture Owner" }, body: "Waiting on the incident review before I can finish this." } as never); } catch { /* comments are optional dressing */ }
  askDecision(path.join(root, ".dodd"), { question: "Approve the evidence retention policy for imported statements?", options: ["yes", "no", "later"], asked_by: { kind: "task", ref: made[12].id } }, { resolveTask: (ref: string) => store.get(ref)?.id ?? null });
  askDecision(path.join(root, ".dodd"), { question: "Ship Orbit 2.8.1 on Friday or wait for the crash fix?", options: ["Friday", "wait"], asked_by: { kind: "task", ref: made[7].id } }, { resolveTask: (ref: string) => store.get(ref)?.id ?? null });

  // ---- missions, sessions filed under them ---------------------------------------------------------
  const mission = (slug: string, title: string, status: string, project: string, prio: string, objective: string) =>
    put(`content/missions/${slug}/README.md`, `---\ntype: mission\nschema_version: 1\nstatus: ${status}\ncreated: "${slug.slice(0, 10)}"\npriority: ${prio}\ntags: [ops, reports]\nproject: ${project}\n---\n\n# Mission: ${title}\n\n## Objective\n\n${objective}\n\n## Status\n\n${"Progress is tracked in the roadmap; the open questions are with the owner. ".repeat(3)}\n`);
  mission("2026-12-01-atlas-hardening", "Atlas deployment hardening and recovery readiness", "active", "ATLAS", "P1", "Harden the deploy path and prove the rollback works under a real incident drill.");
  mission("2026-12-03-orbit-release-train", "Orbit release train 2.8", "active", "ORBIT", "P1", "Ship 2.8.1 and stabilise the offline cache before the holiday freeze.");
  mission("2026-11-20-ledger-audit-trail", "Ledger audit trail research", "on-hold", "LEDGER", "P3", "Decide how long statements are kept and how changes are proven.");
  mission("2026-10-05-onboarding-guides", "Rewrite the onboarding guides", "complete", "ATLAS", "P2", "Replace the old guides with the generated set.");
  mission("2026-12-10-draft-export-review", "Review the export design", "draft", "", "P2", "A draft mission with no project yet.");
  put("content/missions/2026-12-01-atlas-hardening/sessions/2026-12-02-first-drill/summary.md", `---\nschema: 3\ntitle: "Session: First rollback drill"\ndate: "2026-12-02"\nharness: claude-code\n---\n\n# First rollback drill\n\nRan the drill against staging; the rollback took nine minutes.\n`);
  put("content/missions/2026-12-03-orbit-release-train/sessions/2026-12-05-cache-spike/summary.md", `---\nschema: 3\ntitle: "Session: Offline cache spike"\ndate: "2026-12-05"\nharness: codex\n---\n\n# Offline cache spike\n\nFound the empty-cache crash.\n`);

  // ---- roadmaps ---------------------------------------------------------------------------------------
  put("content/roadmaps/2026-q4-atlas-recovery/README.md", `---\ntype: roadmap\ntitle: Atlas recovery readiness\nstatus: active\n---\n\n# Atlas recovery readiness\n\nGet from an untested rollback to a practised one.\n`);
  put("content/roadmaps/2026-q4-atlas-recovery/streams/deploys.yaml", `stream: deploys
title: Deploy path
updated: "${iso(1)}"
summary: Make the deploy path boring.
owner_actions:
  - title: Approve the maintenance window
    task: ${made[0].id}
    why: blocks the dry run
phases:
  - id: "1"
    title: Rollback drill
    items:
      - { step: "1.1", title: Write the drill script, status: done, task: ${made[5].id} }
      - { step: "1.2", title: Run the drill on staging, status: doing, task: ${made[1].id} }
      - { step: "1.3", title: Review the incident timeline, status: todo, task: ${made[0].id} }
  - id: "2"
    title: Token rotation
    items:
      - { step: "2.1", title: Document rotation without downtime, status: todo, task: ${made[2].id} }
      - { step: "2.2", title: Rehearse rotation, status: blocked, blocked_by: ["2.1"] }
`);
  put("content/roadmaps/2026-q4-atlas-recovery/streams/data.yaml", `stream: data
title: Data and exports
updated: "${iso(2)}"
phases:
  - id: "1"
    title: Exports
    items:
      - { step: "1.1", title: Move the nightly export, status: doing, task: ${made[1].id} }
      - { step: "1.2", title: Verify checksums, status: waiting, task: ${made[3].id} }
`);
  put("content/roadmaps/2026-q4-orbit-release/README.md", `---\ntype: roadmap\ntitle: Orbit 2.8 release train\nstatus: active\n---\n\n# Orbit 2.8 release train\n`);
  put("content/roadmaps/2026-q4-orbit-release/streams/train.yaml", `stream: train\ntitle: Release train\nphases:\n  - id: "1"\n    title: Candidate\n    items:\n      - { step: "1.1", title: Cut 2.8.1, status: doing, task: ${made[7].id} }\n      - { step: "1.2", title: Fix the cold start crash, status: todo, task: ${made[6].id} }\n`);

  // ---- library: knowledge, decisions, learnings ---------------------------------------------------------
  const note = (rel: string, type: string, title: string, extra = "") => put(rel, `---\ntype: ${type}\ntitle: ${title}\ncreated: 2026-12-0${1 + (rel.length % 8)}\ntags: [export, ops]\n${extra}---\n\n# ${title}\n\n${"This record explains what was found, how it was checked, and what to do next. ".repeat(6)}\n\n## Details\n\n- A first detail.\n- A second detail.\n`);
  note("content/vault/learnings/export-checksums/README.md", "learning", "Export checksums are computed twice");
  note("content/vault/learnings/known-issues/README.md", "learning", "Known issues and tool gotchas");
  note("content/vault/decisions/storage-account-move/README.md", "decision", "Move exports to the new storage account");
  note("content/vault/decisions/retention-policy/README.md", "decision", "Retention policy for imported statements");

  // ---- lessons (approved baseline, then pending changes) ----------------------------------------------
  const lessonsDir = path.join(root, "content", "vault", "lessons");
  const lesson = (id: string, extra = "", body = "Body of the lesson.\n") => put(`content/vault/lessons/${id}/README.md`, `---\ntype: lesson\nid: ${id}\ntitle: Title of ${id}\nsummary: Summary for ${id}, long enough to wrap when shown in a register on a phone.\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\n  input: ["deploy"]\ncreated: 2026-10-01\nlast_verified: 2026-12-01\n${extra}---\n\n${body}`);
  for (const id of ["verify-before-claiming", "shell-multiline-write-file", "confirm-commit-target-repo", "refresh-pr-description", "anchor-candidate-causes"]) lesson(id);
  const lessons = await import("@dodd/lessons");
  fs.writeFileSync(path.join(root, "dodd.config.yaml"), fs.readFileSync(path.join(root, "dodd.config.yaml"), "utf8"));
  lessons.createBaseline(root, (id: string) => fs.readFileSync(path.join(lessonsDir, id, "README.md"), "utf8"));
  lesson("refresh-pr-description", "always: true\n", "Body changed after approval.\n");
  lesson("brand-new-lesson", "", "A brand new lesson awaiting approval.\n");

  // ---- knowledge updates (a pending and an applied proposal) ------------------------------------------
  const { createProjectContextService } = await import("@dodd/project-context");
  const { createHash } = await import("node:crypto");
  const hash = (t: string) => createHash("sha256").update(t).digest("hex");
  const svc = createProjectContextService({ workspaceRoot: root });
  const guide = path.join(root, "content", "projects", "atlas", "README.md");
  svc.proposeUpdate({ project: "ATLAS", sourceId: "atlas-guide", expectedDigest: hash(fs.readFileSync(guide, "utf8")), text: fs.readFileSync(guide, "utf8").replace("3. Announce the window.", "3. Announce the window.\n4. Confirm the rollback owner is on call.\n"), reason: "Add the on-call check that the October review asked for." });
  const orbit = path.join(root, "content", "projects", "orbit", "README.md");
  svc.proposeUpdate({ project: "ORBIT", sourceId: "orbit-guide", expectedDigest: hash(fs.readFileSync(orbit, "utf8")), text: fs.readFileSync(orbit, "utf8") + "\nThe offline cache must tolerate an empty first launch.\n", reason: "Record the cold start lesson." });

  // ---- inbox notes -----------------------------------------------------------------------------------
  const notes: [string, string][] = [
    ["Check whether the export checksum can be streamed", "Ask Mira if hashing while uploading is safe for the archive format."],
    ["Orbit onboarding copy is too long", "The second screen has three paragraphs. Cut to one."],
    ["Idea: weekly digest of closed tasks per project", "Could be a job that writes a note. Needs a format first."],
    ["Renew the staging certificate", "Expires on the 20th."],
    ["Ledger: ask the accountant about the retention period", ""],
    ["A very long captured thought that keeps going to test how a single line of captured text wraps in the inbox register on a narrow phone screen", "Body."],
  ];
  notes.forEach(([title, body], i) => put(`content/inbox/${iso(6 - i).slice(0, 10)}-note-${i + 1}.md`, `---\ntitle: ${JSON.stringify(title)}\ntype: inbox\ncaptured: ${iso(6 - i)}\n---\n\n${body}\n`));

  // ---- sessions (Claude + Codex), in their own homes ---------------------------------------------------
  const sess = path.join(root, "..", path.basename(root) + "-homes");
  clear(sess);
  const claudeHome = path.join(sess, "claude");
  const codexHome = path.join(sess, "codex");
  const work = path.join(sess, "work");
  fs.mkdirSync(work, { recursive: true });
  const jl = (rs: unknown[]) => rs.map((r) => JSON.stringify(r)).join("\n") + "\n";
  const cl = (n: number, mins: number) => iso(n, 8 + Math.floor(mins / 60)).replace(/:\d\d\./, `:${String(mins % 60).padStart(2, "0")}.`);
  const claudeSessions: [string, string, number, string[]][] = [
    ["c1a0de00-0000-4000-8000-000000000001", "Why does the Atlas export take twice as long after the storage move", 0, ["Checking the export logs.", "The checksum runs twice: once on upload and once on verify."]],
    ["c1a0de00-0000-4000-8000-000000000002", "Draft the migration notes for the renamed reporting columns", 1, ["Reading the schema.", "Here is the draft."]],
    ["c1a0de00-0000-4000-8000-000000000003", "Review the Orbit offline cache design", 3, ["Looking at the cache module.", "The empty first launch path is not covered."]],
    ["c1a0de00-0000-4000-8000-000000000004", "Fix the rollback drill script so it stops on the first failure", 5, ["Done."]],
  ];
  for (const [id, prompt, d, replies] of claudeSessions) {
    const dir = path.join(claudeHome, "projects", "C--work");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), jl([
      { type: "user", sessionId: id, cwd: work, timestamp: cl(d, 1), message: { role: "user", content: prompt } },
      ...replies.map((t, i) => ({ type: "assistant", sessionId: id, cwd: work, timestamp: cl(d, 2 + i), message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: t }], usage: { input_tokens: 1200, output_tokens: 300 } } })),
      { type: "user", sessionId: id, cwd: work, timestamp: cl(d, 9), message: { role: "user", content: "Thanks, please continue with the next step" } },
    ]));
  }
  const cx = (d: number, m: number) => cl(d, m);
  const codexSessions: [string, string, number, string][] = [
    ["01a0aaaa-0000-7000-8000-00000000a001", "Find out why the Orbit nightly build fails on the integration step", 0, "The integration step fails because the cache is stale."],
    ["01a0aaaa-0000-7000-8000-00000000a002", "Review pull request 412 for correctness bugs", 2, "No bugs found."],
    ["01a0aaaa-0000-7000-8000-00000000a003", "Write the token rotation runbook", 4, "Drafted."],
  ];
  for (const [id, prompt, d, reply] of codexSessions) {
    const dt = new Date(iso(d));
    const dir = path.join(codexHome, "sessions", String(dt.getUTCFullYear()), String(dt.getUTCMonth() + 1).padStart(2, "0"), String(dt.getUTCDate()).padStart(2, "0"));
    fs.mkdirSync(dir, { recursive: true });
    const meta = { timestamp: cx(d, 0), type: "session_meta", payload: { id, session_id: id, timestamp: cx(d, 0), cwd: work, originator: "codex-tui", cli_version: "0.159.0", source: "cli" } };
    const msg = (m: number, role: string, text: string) => ({ timestamp: cx(d, m), type: "response_item", payload: { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] } });
    fs.writeFileSync(path.join(dir, `rollout-${dt.toISOString().slice(0, 10)}T08-00-00-${id}.jsonl`), jl([meta, { timestamp: cx(d, 0), type: "turn_context", payload: { turn_id: "t1", cwd: work, model: "gpt-5.6-sol" } }, msg(1, "user", prompt), msg(3, "assistant", reply)]));
  }

  // ---- activation groups (skills + a check), approve a baseline, then change ---------------------------
  fs.mkdirSync(path.join(root, ".claude", "skills"), { recursive: true });
  const activation = await import("@dodd/activation");
  const { POST } = await import("../../app/api/activation/route");
  const HOST = "127.0.0.1:38472";
  const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const skillText = (n: number, extra = "") => `---\nname: skill-${n}\ndescription: ${"Use when the owner asks for a long, careful thing. ".repeat(3)}\n---\n\n# Skill ${n}\n\n${"A step that explains what to do and why it matters. \n".repeat(20)}${extra}`;
  const writeSkill = (r: ".claude" | ".agents", name: string, files: Record<string, string>) => { for (const [rel, data] of Object.entries(files)) put(`${r}/skills/${name}/${rel}`, data); };
  for (let n = 1; n <= 6; n++) writeSkill(n % 2 ? ".claude" : ".agents", `skill-${n}`, { "SKILL.md": skillText(n), "scripts/run.mjs": `export const run = () => ${n};\n` });
  const commands = (n: number) => [{ label: "verify.quick", command: `pnpm -r typecheck --filter project-${n}` }, { label: "verify.full", command: "pnpm -r test && node ops/scripts/leak-scan.mjs" }];
  for (let n = 1; n <= 2; n++) activation.observeCheck(root, { key: `check:PROJ${n}/main`, commands: commands(n) } as never);
  const preview = activation.currentSetPreview(root);
  const res = await POST(new Request(`http://${HOST}/api/activation`, { method: "POST", headers: BROWSER, body: JSON.stringify({ action: "approve-current", expected: Object.fromEntries(preview.approve.map((a: { group: string; digest: string }) => [a.group, a.digest])), confirmed: true }) }));
  if (res.status !== 200) throw new Error("baseline approval failed: " + (await res.text()));
  if (examples) {
    // Use the same local intake and activation paths as the dashboard tests.
    // Only our fixed synthetic view is approved. It receives no runtime grants.
    const log = `content/missions/general/sessions/${ymd(0)}-example/interaction-log.md`;
    put(log, [
      "---", "date: " + ymd(0), "---", "", "```yaml",
      "lesson-candidates:",
      "  - title: Check the release tag",
      "    summary: Compare the installed version to the latest tag before reporting an update.",
      "improvement-candidates:",
      "  - title: Show the last successful refresh",
      "    summary: Display the last successful refresh time beside the project feed.",
      "    layer: core", "```", "",
    ].join("\n"));
    lessons.runIntake(root, { now: NOW.getTime() });
    lessons.runProposalsIntake(root);
    if (!lessons.readQueue(root).items.some((i) => i.status === "pending") ||
        !lessons.readProposals(root).items.some((i) => i.status === "pending")) throw new Error("example intake failed");
    put("content/projects/orbit/app/view.yaml", "schema: dodd.view/1\nlabel: Orbit workspace\nentry: index.html\nactions: [task.get, knowledge.propose]\n");
    put("content/projects/orbit/app/index.html", "<main><h1>Orbit release</h1><p>Check the mobile release checklist and offline cache test results.</p></main>\n");
    const view = activation.pendingGroups(root).groups.find((g) => g.group === "view:ORBIT/app");
    if (!view?.current || view.approved) throw new Error("expected a new example view");
    activation.approveGroup(root, { group: view.group, expectedCurrentDigest: view.current.digest, expectedApprovedDigest: null });
    if (activation.approvedView(root, "ORBIT").status !== "ok") throw new Error("example view unavailable");
  }
  writeSkill(".claude", "skill-1", { "SKILL.md": skillText(1, "\nA new paragraph at the end.\n") });
  writeSkill(".claude", "brand-new", { "SKILL.md": skillText(99) });
  fs.rmSync(path.join(root, ".claude", "skills", "skill-3"), { recursive: true });
  activation.observeCheck(root, { key: "check:PROJ1/main", commands: [...commands(1), { label: "verify.deep", command: "pnpm -r test:e2e" }] } as never);

  // ---- what the flows need beyond the shared review fixture ---------------------------------------------
  const { openRunStore } = await import("../../../../packages/run-state/src/store.ts");
  const dbDir = path.join(root, ".dodd", "jobs");
  fs.mkdirSync(path.join(dbDir, "logs"), { recursive: true });
  const runs = openRunStore(path.join(dbDir, "run-state.db"));
  const run = (job: string, daysAgo: number, hour: number, status: "success" | "failed", extra: Record<string, unknown> = {}) => {
    const startedAt = iso(daysAgo, hour);
    const id = runs.startRun({ jobName: job, trigger: (extra.trigger as "cron") ?? "cron", startedAt, scheduledAt: startedAt });
    const logPath = path.join(dbDir, "logs", `${job}-${id}.log`);
    fs.writeFileSync(logPath, Array.from({ length: 40 }, (_, i) => `${startedAt} [${job}] step ${i + 1}: ${i === 39 && status === "failed" ? "ERROR: could not read C:\\Users\\you\\Documents\\Projects\\atlas\\content\\vault\\lessons\\verify-before-claiming\\README.md (ENOENT)" : "reading content and writing the report for this run, nothing unusual"}`).join("\n") + "\n");
    runs.finishRun(id, { status, exitCode: status === "success" ? 0 : 1, durationMs: 4000 + daysAgo * 900, logPath, endedAt: new Date(Date.parse(startedAt) + 5000 + daysAgo * 900).toISOString(), costUsd: 0, error: status === "failed" ? "exit 1: could not read a lesson file (ENOENT)" : null, ...(extra.degraded ? { degraded: true, deniedTools: ["Bash(git push:*)", "WebFetch"] } : {}) });
  };
  // notes-digest: daily, healthy, 14 days
  for (let d = 14; d >= 0; d--) run("notes-digest", d, 6, "success");
  // lessons-intake: hourly-ish; the last 3 failed (a streak)
  for (let d = 10; d >= 1; d--) run("lessons-intake", d, 7, "success");
  for (const h of [5, 7, 9]) run("lessons-intake", 0, h, "failed");
  // maintenance-review: weekly; last one degraded
  for (const d of [28, 21, 14, 7]) run("maintenance-review", d, 8, "success");
  run("maintenance-review", 0, 8, "success", { degraded: true });
  // proposals-intake: mixed, one manual
  for (let d = 12; d >= 0; d -= 2) run("proposals-intake", d, 10, d === 4 ? "failed" : "success", d === 0 ? { trigger: "manual" } : {});
  // release-check: never run (left alone on purpose). dodd-improve-weekly: off, two old runs.
  run("dodd-improve-weekly", 30, 9, "success"); run("dodd-improve-weekly", 23, 9, "success");

  // ---- owner questions with long options (Review) -------------------------------------
  const first = made[0].id;
  const opts = { resolveTask: (ref: string) => store.get(ref)?.id ?? null };
  askDecision(path.join(root, ".dodd"), { question: "Q73: Three pack repos (workspace-automation, widget, GitHub) lack the deploy key secret, so their CI cannot run the contract tests against the private core. How should we fix it?", options: ["A: You add the secret (reuse the Worktrees pack's key), recommended because it is one click per repo", "B: Give the agents App secrets and admin write; the coordinator makes the change itself", "C: Leave it; rely on reviewers' local contract runs until the public release"], asked_by: { kind: "session", ref: "fixture-session" } }, opts);
  askDecision(path.join(root, ".dodd"), { question: "Which storage tier should the nightly export archive use after the move to the new account?", options: ["Hot tier for 30 days, then cool", "Cool tier from day one (cheaper, slower restore)", "Archive tier with a 15-hour restore window"], asked_by: { kind: "task", ref: first } }, opts);
  askDecision(path.join(root, ".dodd"), { question: "Approve the Orbit 2.8.1 release notes as drafted?", options: ["yes", "no"], asked_by: { kind: "session", ref: "fixture-session-2" } }, opts);

  // ---- more inbox notes (to ~15) -----------------------------------------------------------------------
  const more = [
    "Ask the vendor about the invoice for November", "Look at the slow query on the weekly report", "Book the rollback drill room for Thursday",
    "Try the new offline cache library in a spike", "Write down the deploy token rotation steps before I forget them", "Check the uptime widget's data source",
    "Remind Mira about the checksum review", "Draft the holiday freeze announcement", "Compare object storage prices once more",
  ];
  more.forEach((t, i) => put(`content/inbox/${iso(13 - i).slice(0, 10)}-extra-${i + 1}.md`, `---\ntitle: ${JSON.stringify(t)}\ntype: inbox\ncaptured: ${iso(13 - i)}\n---\n\nCaptured from the phone.\n`));

  // ---- long Windows paths on a project (Task settings, pack Folder) ----------------------------------
  const settings = path.join(root, "content", "tasks", "settings.yaml");
  fs.writeFileSync(settings, fs.readFileSync(settings, "utf8").replace("  - { key: ATLAS, name: Atlas reporting platform }", "  - key: ATLAS\n    name: Atlas reporting platform\n    description: The reporting platform behind the weekly operations review, its deploys, its price feeds and the incident process\n    link: projects/atlas\n    dir: 'C:\\Users\\you\\Documents\\Projects\\fixture_org\\atlas-reporting-platform\\apps\\weekly-operations-review'\n    dirs:\n      - 'C:\\Users\\you\\Documents\\Projects\\.wt\\atlas-core\\feat-nightly-export-storage-account-move'\n      - 'D:\\Shared\\Very Long Folder Name For Exports\\nightly'"));

  console.log(JSON.stringify({ root, CLAUDE_CONFIG_DIR: claudeHome, CODEX_HOME: codexHome }));
})().catch((e) => { console.error(e); process.exit(1); });
