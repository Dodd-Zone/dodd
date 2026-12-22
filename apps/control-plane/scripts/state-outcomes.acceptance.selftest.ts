// @selftest react-server
// Acceptance for shareable outcomes (v0.51 package L), through the real dashboard routes,
// a real git clone and the real state-backup / state-inventory commands. Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/state-outcomes.acceptance.selftest.ts
//
// Checks: each settled effect leaves one short outcome and no sensitive payload; a retry
// adds nothing; a fresh clone sees the outcomes and no private state; a private restore
// brings back the pending items and receipts; the inventory tells absent from empty.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fs.mkdtempSync(path.join(tmpdir(), "dodd-outcomes-acceptance-"));
const ws = path.join(root, "ws");
const clone = path.join(root, "clone");
const backup = path.join(root, "backup");
fs.mkdirSync(ws);
process.env.DODD_HOME = ws;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;
process.env.DODD_NO_BROWSER = "1";

const core = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const script = (name: string) => path.join(core, "ops", "scripts", name);
const node = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, DODD_HOME: "", ...env } });
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=t", "-c", "user.email=noreply", ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const put = (rel: string, text: string) => {
  const file = path.join(ws, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const walk = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
const SECRET = "hunter2secret-NOTE-ONLY";
const CONTEXT = "private-context-detail";
// Words that must never reach a tracked outcome: a free-text answer, an address and a path in a
// question, and a path and an address in a knowledge update's reason.
const FREE = "wire-the-money-to-IBAN-FREETEXT";
const MAIL = ["pat.private", "corp-example.org"].join("@");
const QPATH = ["D:", "corp", "plans", "q3-budget.docx"].join("\\");
const RPATH = ["", "srv", "customers", "acme", "notes.md"].join("/");
let n = 0;
const ok = (c: unknown, m: string) => { n += 1; assert.ok(c, m); };

async function main() {
  put("dodd.config.yaml", "{}\n");
  put(".gitignore", ".dodd/\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n");
  const guide = put("content/projects/atlas/README.md", "# Notes\nOriginal guidance.\n");
  put("project-context.yaml", "version: 1\nsources:\n  - {id: atlas, path: projects/atlas/README.md, owner: AA}\n");
  git(ws, "init", "-q", "-b", "main");

  const { POST: ask } = await import("../app/api/decisions/route");
  const { POST: answer } = await import("../app/api/decisions/[id]/answer/route");
  const { POST: withdraw } = await import("../app/api/decisions/[id]/withdraw/route");
  const { POST: knowledge } = await import("../app/api/knowledge-updates/route");
  const { POST: lessons } = await import("../app/api/lessons/candidates/route");
  const { addCandidate } = await import("@dodd/lessons");
  const json = (body: unknown, headers: Record<string, string> = {}) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } });
  const asked = async (kind: "job" | "session", ref: string, question = "Ship on Friday?") => {
    const res = await ask(new Request("http://localhost:38472/api/decisions", json({ question, options: ["yes", "no"], context: CONTEXT, asked_by: { kind, ref } })));
    assert.equal(res.status, 201);
    return (await res.json()) as { id: string };
  };
  const post = (route: typeof answer, id: string, body: unknown) => route(new Request(`http://localhost:38472/api/decisions/${id}`, json(body)), { params: Promise.resolve({ id }) });

  // Effects through the real entry points.
  const job = await asked("job", "nightly-digest");
  const session = await asked("session", "s-1");
  const dropped = await asked("job", "weekly");
  const free = await asked("job", "report");
  const leaky = await asked("session", "s-2", `Send ${QPATH} to ${MAIL}? ${"more words ".repeat(30)}`);
  ok(!fs.existsSync(path.join(ws, "content", "outcomes")), "asking leaves nothing tracked");
  ok((await post(answer, free.id, { choice: FREE })).status === 200, "a free-text answer is accepted");
  ok((await post(answer, leaky.id, { choice: "yes" })).status === 200, "a question with an address and a path is answered");
  ok((await post(answer, job.id, { choice: "yes", note: `call me, ${SECRET}` })).status === 200, "a job question is answered");
  ok((await post(answer, session.id, { choice: "no" })).status === 200, "a session question is answered");
  ok((await post(withdraw, dropped.id, { reason: "dismissed" })).status === 200, "a question is withdrawn");

  const HOST = "127.0.0.1:38472";
  const browser = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin" };
  const kpost = async (body: unknown) => {
    const res = await knowledge(new Request(`http://${HOST}/api/knowledge-updates`, json(body, browser)));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const proposal = await kpost({ action: "propose", project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(guide, "utf8")), text: "# Notes\nReviewed guidance.\n", reason: `Clarify the guidance (see ${RPATH}, ask ${MAIL})` });
  assert.equal(proposal.status, 200);
  const apply = { action: "apply", project: "AA", proposalId: proposal.body.id, reviewedDigest: proposal.body.nextDigest, confirmed: true };
  ok((await kpost(apply)).status === 200, "a knowledge update is applied");

  const TOKEN = ["ghp", "a1b2c3d4e5".repeat(4)].join("_");
  const cand = addCandidate(ws, { source: { kind: "migration", path: "private/evidence.md" }, draft: { title: `Rotate ${TOKEN} before ${QPATH}`, summary: `Private summary ${SECRET}` } }).cid;
  const reject = () => lessons(new Request("http://localhost:38472/api/lessons/candidates", json({ action: "reject", cid: cand })));
  const rejected = await reject();
  ok(rejected.status === 200 && ((await rejected.json()) as { outcome?: { status: string } }).outcome?.status === "created", "a lesson candidate is rejected and its outcome created");

  const outDir = path.join(ws, "content", "outcomes");
  // The outcomes themselves: the folder also holds its own .gitignore, and never a temp or lock file.
  const outcomeFiles = () => walk(outDir).filter((f) => !path.basename(f).startsWith("."));
  ok(walk(outDir).every((f) => !f.endsWith(".tmp")), "no temp or lock file is left in the outcomes folder");
  const snapshot = () => outcomeFiles().sort().map((f) => `${path.relative(outDir, f)}:${hash(fs.readFileSync(f, "utf8"))}`);
  const first = snapshot();
  ok(first.length === 7, `one outcome per effect (got ${first.length})`);
  const tracked = outcomeFiles().map((f) => fs.readFileSync(f, "utf8")).join("\n");
  ok(!tracked.includes(SECRET) && !tracked.includes(CONTEXT), "no note and no context in any outcome");
  ok(!tracked.includes("IBAN") && !tracked.includes("FREETEXT") && tracked.includes("other (free text)"), "a free-text answer is recorded as such, never its words");
  ok(!/pat\.private|corp-example|q3-budget|corp.plans|customers|acme|notes\.md/.test(tracked), "no address and no path from a question or a reason");
  ok(!tracked.includes("ghp_") && !tracked.includes("Rotate") && !tracked.includes("Private summary") && !tracked.includes("private/evidence"), "no title, token, summary or source path from a lesson candidate");
  ok(/effect: "rejected"/.test(tracked) && /effect: "withdrawn"/.test(tracked) && /effect: "applied"/.test(tracked) && (tracked.match(/effect: "answered"/g) ?? []).length === 4, "the effects are recorded");
  ok(outcomeFiles().every((f) => fs.readFileSync(f, "utf8").length < 900), "each outcome is short");

  // Retry: the same apply reports it was already applied, and nothing is added or rewritten.
  ok((await kpost(apply)).body.alreadyApplied === true, "the repeat apply is a retry");
  ok((await post(answer, job.id, { choice: "yes" })).status === 200, "the job answer is repeated");
  const rejectedAgain = await reject();
  ok(rejectedAgain.status === 200 && ((await rejectedAgain.json()) as { outcome?: { status: string } }).outcome?.status === "same", "the lesson rejection is repeated");
  const afterRetry = snapshot();
  ok(afterRetry.length === 7, "a retry adds no outcome");
  ok(afterRetry.filter((s) => s.startsWith(`decision${path.sep}${job.id.toLowerCase()}.md`) || s.startsWith(`decision/${job.id.toLowerCase()}.md`)).length === 1, "and the question still has one file");

  // Commit the workspace, then look at it from a fresh clone.
  git(ws, "add", "-A");
  git(ws, "commit", "-q", "-m", "workspace");
  git(root, "clone", "-q", ws, clone);
  const view = JSON.parse(node([script("state-inventory.mjs"), "--ws", clone, "--json"]).stdout);
  ok(view.state === "absent" && view.present === false, "a fresh clone has no private state");
  ok(view.outcomes.state === "present" && view.outcomes.total === 7 && view.outcomes.invalid === 0, "but it sees the seven shareable outcomes");
  const { decisionQueueState, getDecision } = await import("@dodd/tasks");
  ok(decisionQueueState(path.join(clone, ".dodd")) === "absent", "the clone's decision queue is absent, not empty");
  ok(git(clone, "status", "--porcelain").trim() === "", "reading changes nothing in the clone");

  // A private restore brings back the pending items and receipts, not the outcomes' job.
  const created = node([script("state-backup.mjs"), "create", backup, "--ws", ws]);
  assert.equal(created.status, 0, created.stdout + created.stderr);
  const restored = node([script("state-backup.mjs"), "restore", backup, "--ws", clone]);
  assert.equal(restored.status, 0, restored.stdout + restored.stderr);
  const cloneState = path.join(clone, ".dodd");
  ok(decisionQueueState(cloneState) === "present", "the restored queue is present");
  const back = getDecision(cloneState, job.id);
  ok(back?.answer?.choice === "yes" && back.context === CONTEXT, "the restored question keeps its context");
  const receipt = fs.readdirSync(path.join(cloneState, "knowledge-updates")).filter((f) => f.endsWith(".receipt.json"));
  ok(receipt.length === 1 && JSON.parse(fs.readFileSync(path.join(cloneState, "knowledge-updates", receipt[0]), "utf8")).status === "applied", "the full receipt is back");
  const after = JSON.parse(node([script("state-inventory.mjs"), "--ws", clone, "--json"]).stdout);
  ok(after.state === "present" && !after.absent.includes("decisions") && after.entries.find((e: { path: string }) => e.path === "decisions").state === "present", "the inventory now sees the private state");
  const restoredLesson = (await import("@dodd/lessons")).readQueue(clone).items.find((i: { cid: string }) => i.cid === cand) as { status: string; rejectionOutcome?: { id: string } } | undefined;
  ok(restoredLesson?.status === "rejected" && !!restoredLesson.rejectionOutcome?.id && fs.existsSync(path.join(clone, "content", "outcomes", "lesson", `${restoredLesson.rejectionOutcome.id}.md`)), "the lesson's private receipt is restored and names the tracked outcome");
  ok(after.outcomes.total === 7, "and the tracked outcomes are unchanged");

  // Delivery in the clone republishes the same bytes: git sees no change.
  const { markDelivered } = await import("@dodd/tasks");
  markDelivered(cloneState, [{ id: job.id, answer: back!.answer }]);
  ok(git(clone, "status", "--porcelain").trim() === "", "delivering in the clone changes no tracked file");
  console.log(`state outcomes acceptance: ${n} checks passed`);
}

main().then(() => fs.rmSync(root, { recursive: true, force: true }), (e) => { console.error(e); fs.rmSync(root, { recursive: true, force: true }); process.exitCode = 1; });
