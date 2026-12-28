// @selftest react-server
// The Review page's history on a made-up workspace (lib/data/review-history.ts, GET /api/review/history):
// a fresh workspace; items that wait in the queue (lib/data/review-queue.ts) decided on their real routes
// and found again under the same id; every outcome with its detail, target and decider; 214 decisions paged
// while two more arrive; the filters together; each store damaged in turn; and loading only reads.
// Temp workspace and a stub gh (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/review-history.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewHistory, ReviewHistoryQuery, ReviewHistoryRow } from "../lib/review-history";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-review-history-"));
const ghDir = fs.mkdtempSync(path.join(tmpdir(), "dodd-review-history-gh-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_GH_BIN: path.join(ghDir, "fake-gh.mjs"), GH_TOKEN: "tok-selftest" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_ACCOUNTS", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
fs.writeFileSync(process.env.DODD_GH_BIN!, 'if (process.argv[2] === "issue" && process.argv[3] === "create") console.log("https://github.com/o/r/issues/1");\n');

const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY = (n: number) => `2026-11-${String(n).padStart(2, "0")}T09:00:00.000Z`;

const at = (rel: string) => path.join(workspace, rel);
const read = (rel: string) => fs.readFileSync(at(rel), "utf8");
/** Written as the stores write: into place by a rename, and private state for the owner only (on Linux and
 *  macOS a state file that others may read counts as damaged). */
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(`${at(rel)}.new`, typeof text === "string" ? text : JSON.stringify(text, null, 1), { mode: rel.startsWith(".dodd/") ? 0o600 : 0o666 });
  fs.renameSync(`${at(rel)}.new`, at(rel));
};
const lessonFile = (id: string, extra = "") => put(`content/vault/lessons/${id}/README.md`, `---\ntype: lesson\nid: ${id}\ntitle: Title ${id}\nsummary: Summary for ${id}.\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\n  input: ["deploy"]\ncreated: 2026-10-01\nlast_verified: 2026-10-23\n${extra}---\n\nBody.\n`);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Every file of the workspace with its bytes and modification time. */
type Snapshot = Map<string, { bytes: Buffer; mtime: number }>;
function snapshot(): Snapshot {
  const out: Snapshot = new Map();
  for (const e of fs.readdirSync(workspace, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    out.set(path.relative(workspace, file).replaceAll("\\", "/"), { bytes: fs.readFileSync(file), mtime: fs.statSync(file).mtimeMs });
  }
  return out;
}
const changed = (a: Snapshot, b: Snapshot) => [...new Set([...a.keys(), ...b.keys()])].filter((f) => !a.get(f) || !b.get(f) || !a.get(f)!.bytes.equals(b.get(f)!.bytes) || a.get(f)!.mtime !== b.get(f)!.mtime).sort();
/** Puts the bytes back. A new date alone stays, and the job service's open database is its own. */
function restore(to: Snapshot) {
  const now = snapshot();
  for (const rel of changed(to, now)) {
    const was = to.get(rel);
    if (rel.startsWith(".dodd/jobs/") || (was && now.get(rel)?.bytes.equals(was.bytes))) continue;
    if (was) put(rel, was.bytes.toString("utf8"));
    else fs.rmSync(at(rel), { force: true });
  }
}

/** A value is only kept when nothing it came from changed just before the read. */
function age() {
  const then = new Date(Date.now() - 60_000);
  for (const e of fs.readdirSync(workspace, { recursive: true, withFileTypes: true })) fs.utimesSync(path.join(e.parentPath, e.name), then, then);
}

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`[review-history selftest] OK   ${name}`); };
const key = (r: ReviewHistoryRow) => `${r.id} ${r.decidedAt}`;

async function main() {
  put("dodd.config.yaml", "moduleRoots: [mods]\nmodules:\n  dodd-improve:\n    config:\n      proposalsRepo: o/r\n");
  put("mods/feed/dodd.module.yaml", "name: feed\ncontributes:\n  inbound:\n    - { id: feed, label: The feed, reader: rows-file, renderer: github, cache: feed.json }\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");

  // As Next does: in the server's React, next/navigation is the server's too.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadReviewHistory, loadReviewHistoryItem } = await import("../lib/data/review-history");
  const { loadDecidedItem, loadHistoryPage } = await import("../lib/pages/review-history");
  const { keyed, readKey } = await import("../lib/review-history");
  const { GET } = await import("../app/api/review/history/route");
  const get = async (query = "") => {
    const r = await GET(new Request(`http://${HOST}/api/review/history${query}`));
    return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json() as ReviewHistory & { error?: string } };
  };
  (await import("../lib/jobs")).getJobsService(); // the dashboard has it open from its start; the Inbound feed reads it

  await check("a fresh workspace has no store: an empty list, nothing unread", async () => {
    assert.deepEqual((await get()).body, { rows: [], next: null, total: 0, all: 0, partial: false, unread: [] });
  });

  // ---- what waits
  put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: [
    { source: "feed", srcLabel: "The feed", type: "deploy", key: "deploy-1", title: "Approve the deploy", url: "https://example.org/deploy/1", age_iso: DAY(9), decision: { kind: "approval", label: "Approve" } },
    { source: "feed", srcLabel: "The feed", type: "mail", key: "mail-1", title: "Just mail", age_iso: DAY(9) },
  ] });
  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const asking = store.create({ title: "Which port", project: "AA" });
  const ask = (text: string, kind: "task" | "job" | "session", ref: string) => tasks.askDecision(stateDir, { question: text, options: ["Yes", "No"], asked_by: { kind, ref } }, { resolveTask: tasks.taskResolver(store) });
  const byTask = ask("Use the new port?", "task", asking.id), byJob = ask("Run it twice?", "job", "nightly"), bySession = ask("Keep the log?", "session", "someone"), legacy = ask("Old client?", "session", "older");

  const source = { kind: "report", path: "ops-runs/dodd-improve/2026-11/2026-11-01-dodd-improve.md", date: "2026-11-01" };
  const candidate = (cid: string, title: string) => ({ cid, status: "pending", source: { kind: "log", path: "missions/general/sessions/x/summary.md" }, draft: { title, summary: `${title}, always.`, category: "action", triggers: { prompt: ["port"] } }, why: "", created: DAY(1) });
  put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [candidate("c-take", "Check the port first"), candidate("c-merge", "Read the port"), candidate("c-no", "Guess the port")] });
  const idea = (cid: string, title: string) => ({ cid, status: "pending", source, draft: { title, summary: `${title}.`, layer: "core", evidence: [] }, mentions: [], created: DAY(2) });
  put(".dodd/proposals/queue.json", { version: 1, seen: {}, backfilled: null, items: ["task", "issue", "lesson", "merge", "reject", "done"].map((n) => idea(`p-${n}`, `Idea ${n}`)) });

  const feedback = await import("@dodd/tasks/feedback");
  const report = (happened: string, who = "agent", more: object = {}) => feedback.addFeedback(stateDir, feedback.parseNewFeedback({ kind: "missing", happened, ...more }), { who, label: null, session: null } as never).id;
  const keptReport = report("The filter is missing\nOn the phone.", "agent", { expected: "It is there.", details: "made-up-details" }), rejected = report("Made-up nonsense"), waits = report("Still waits");
  report("My own", "me");

  for (const id of ["alpha", "beta"]) lessonFile(id);
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(workspace, (id) => read(`content/vault/lessons/${id}/README.md`), { now: new Date(DAY(20)) });
  lessonFile("beta", "always: true\n");

  const sources = ["a-new", "a-back", "b-one", "b-two"].map((label) => ({ id: label, path: `projects/${label[0].repeat(2)}/${label}.md`, owner: label[0].toUpperCase().repeat(2) }));
  put("project-context.yaml", { version: 1, sources, projects: {}, discover: { frontmatter: false } });
  const BASE_TEXT = "# Notes\nOriginal.\n", NEXT = `${BASE_TEXT}- Added.\n`, BASE = hash(BASE_TEXT);
  for (const s of sources) put(`content/${s.path}`, BASE_TEXT);
  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: workspace });
  const propose = (sourceId: string, reason: string) => context.proposeUpdate({ project: "AA", sourceId, expectedDigest: BASE, text: NEXT, reason });
  const single = propose("a-new", "Record the port"), back = propose("a-back", "Record the host");
  const set = context.proposeRelatedUpdate({ project: "BB", reason: "Two notes", files: ["b-one", "b-two"].map((sourceId) => ({ sourceId, expectedDigest: BASE, text: NEXT })) });

  const activation = await import("@dodd/activation");
  const skill = (name: string, text: string) => put(`.claude/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Use it.\n---\n\n${text}\n`);
  skill("one", "First."); skill("two", "First.");
  activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])), now: new Date(DAY(21)) });
  const approve = (group: string, when?: string) => {
    const g = activation.pendingGroups(workspace).groups.find((x) => x.group === group && x.state !== "restore")!;
    return activation.approveGroup(workspace, { group, expectedCurrentDigest: g.current?.digest ?? null, expectedApprovedDigest: g.approved?.effectiveDigest ?? null, ...(when ? { now: new Date(when) } : {}) });
  };
  skill("two", "Second.");
  approve("skill:claude/two", DAY(22));
  activation.requestRestore(workspace, { group: "skill:claude/two", toRevision: 1 });
  skill("one", "Second.");
  activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm test" }] });

  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { reviewRequest } = await import("../lib/review-queue");
  type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
  const send = async (call: { path: string; body: unknown }) => {
    const parts = call.path.split("/").slice(2), params: Record<string, string> = {};
    let dir = path.join(APP, "app", "api");
    for (const part of parts) {
      const dynamic = fs.existsSync(path.join(dir, part)) ? null : fs.readdirSync(dir).find((d) => /^\[\w+\]$/.test(d));
      if (dynamic) params[dynamic.slice(1, -1)] = part;
      dir = path.join(dir, dynamic ?? part);
    }
    const { POST } = await import(`../${path.relative(APP, dir).replaceAll("\\", "/")}/route`) as { POST: Handler };
    const r = await POST(new Request(`http://${HOST}${call.path}`, { method: "POST", headers: BROWSER, body: JSON.stringify(call.body) }), { params: Promise.resolve(params) });
    assert.equal(r.status, 200, `${call.path} ${JSON.stringify(call.body)}: ${await r.clone().text()}`);
    return (await r.json()) as Record<string, unknown>;
  };

  // ---- decide what waits, on the routes the page calls
  const queue = await loadReviewQueue();
  /** The waiting id, the action taken, and the id its decision has. */
  const decisions: [string, string | null, string?][] = [
    [`question:${byTask.id}`, "answer-1"], [`question:${byJob.id}`, "withdraw"], [`question:${bySession.id}`, "answer-other"],
    ["candidate:c-take", "accept"], ["candidate:c-merge", "merge"], ["candidate:c-no", "reject"], ["lesson:beta", null],
    [`update:AA/${single.id}`, null], [`update:AA/${back.id}`, null], [`update:BB/${set.id}`, null],
    ["activation:skill:claude/two|restore", null], ["activation:skill:claude/one", null], ["activation:check:AA/main", null],
    ["proposal:p-task", "task"], ["proposal:p-merge", "merge"], ["proposal:p-issue", "issue"], ["proposal:p-lesson", "lesson"], ["proposal:p-reject", "reject"], ["proposal:p-done", "done"],
    ["inbound:feed/deploy-1", "archive"], [`feedback:${keptReport}`, "keep"], [`feedback:${rejected}`, "reject"],
  ];
  const inputs = { reviewed: true, confirm: true, reason: "Not now", note: "#12", text: "Later" };
  /** What the owner chose to merge into, bound to the state it was shown in. */
  const target = (id: string) => {
    if (id === "candidate:c-merge") return { id: "alpha", expected: lessons.shownDigest("lesson-target", fs.readFileSync(at("content/vault/lessons/alpha/README.md"), "utf8")) };
    const idea = lessons.readProposals(workspace).items.find((i) => i.cid === "p-task")!;
    return { id: idea.cid, expected: lessons.shownDigest("proposal-target", idea) };
  };
  for (const [id, chosen] of decisions) {
    const item = queue.items.find((i) => i.id === id);
    assert.ok(item, `${id} waits`);
    const action = item.actions.find((a) => (chosen ? a.id === chosen : a.primary))!;
    if (action.first) await send(action.first);
    const preview = action.preview && String((await send(action.preview)).expectedText);
    await send(reviewRequest(action, { ...inputs, ...(action.needs.includes("target") ? { target: target(id) } : {}), ...(preview ? { preview } : {}) }));
  }
  await send({ path: "/api/inbound/archive", body: { source: "feed", key: "mail-1", archived: true, activityAt: DAY(9) } });
  tasks.answerDecision(stateDir, legacy.id, "No"); // a caller that sends no precondition
  put("content/projects/aa/a-back.md", BASE_TEXT); // back at its old text: nothing to restore

  const history = await loadReviewHistory();
  const by = new Map(history.rows.map((r) => [r.id, r]));

  await check("an id that waited in the queue has the same id after the decision", () => {
    assert.deepEqual(history.unread, []);
    for (const [id] of decisions) assert.equal(by.has(id), id !== `feedback:${rejected}`, `${id}: a rejected report is deleted, and no row says what it was`);
  });

  const taskMade = store.list().find((t) => t.title === "Idea task")!;
  const lesson = (id: string) => ({ label: id, href: "/library/lessons?tab=lessons" });
  await check("every outcome with its title, detail, target, decider and project", () => {
    type Want = [id: string, title: string, outcome: string, detail: string | null, target: object | null, decidedBy: string | null, project: string | null, canRestore?: boolean];
    const wanted: Want[] = [
      [`question:${byTask.id}`, "Use the new port?", "answered", "Yes", { label: asking.key, href: `/tasks?task=${asking.id}` }, "me", "AA"],
      [`question:${byJob.id}`, "Run it twice?", "withdrawn", "dismissed in Review", null, "me", null], // no job of that name is there, so nothing leads to it
      [`question:${bySession.id}`, "Keep the log?", "answered", "Later", null, "me", null],
      [`question:${legacy.id}`, "Old client?", "answered", "No", null, null, null],
      ["candidate:c-take", "Check the port first", "approved", "into lesson check-the-port-first", lesson("check-the-port-first"), "me", null],
      ["candidate:c-merge", "Read the port", "merged", "into lesson alpha", lesson("alpha"), null, null],
      ["candidate:c-no", "Guess the port", "rejected", "Not now", null, "me", null],
      ["lesson:beta", "Title beta", "approved", "lesson beta", lesson("beta"), "me", null],
      ["lesson:lessons-paused", "The current set of lessons", "approved", "The first approval on this computer", { label: "Lessons", href: "/library/lessons?tab=lessons" }, "me", null],
      [`update:AA/${single.id}`, "Record the port", "applied", "projects/aa/a-new.md", null, null, "AA", true],
      [`update:AA/${back.id}`, "Record the host", "applied", "projects/aa/a-back.md", null, null, "AA", false],
      [`update:BB/${set.id}`, "Two notes", "applied", "2 files: projects/bb/b-one.md, projects/bb/b-two.md", null, null, "BB", true],
      ["activation:activation-paused", "The current set of skills, checks and apps", "approved", "The first approval on this computer", null, "me", null],
      ["activation:skill:claude/two", "Skill claude/two, revision 2", "approved", "Revision 2 approved", null, "me", null],
      ["activation:skill:claude/two|restore", "Skill claude/two, revision 3", "approved", "Restored as revision 3", null, "me", null],
      ["activation:skill:claude/one", "Skill claude/one, revision 2", "approved", "Revision 2 approved", null, "me", null],
      ["activation:check:AA/main", "Check AA/main, revision 1", "approved", "Revision 1 approved", null, "me", "AA"],
      ["proposal:p-task", "Idea task", "task", `task ${taskMade.key ?? taskMade.id}`, { label: taskMade.key ?? taskMade.id, href: `/tasks?task=${taskMade.id}` }, null, null],
      ["proposal:p-issue", "Idea issue", "issue", "issue https://github.com/o/r/issues/1", { label: "Issue", href: "https://github.com/o/r/issues/1" }, null, null],
      ["proposal:p-lesson", "Idea lesson", "lesson", "To the lesson candidates", { label: "Lesson candidates", href: "/review?kind=candidate" }, null, null],
      ["proposal:p-merge", "Idea merge", "merged", 'into "Idea task"', { label: "Idea task", href: "/review?item=proposal%3Ap-task" }, null, null],
      ["proposal:p-reject", "Idea reject", "rejected", "Not now", null, "me", null],
      ["proposal:p-done", "Idea done", "done", "#12", null, null, null],
      ["inbound:feed/deploy-1", "Approve the deploy", "archived", "Approve", { label: "The feed", href: "https://example.org/deploy/1" }, null, null],
      [`feedback:${keptReport}`, "The filter is missing", "kept", null, null, "me", null],
    ];
    for (const [id, title, outcome, detail, target, decidedBy, project, canRestore = false] of wanted) {
      const row = by.get(id);
      assert.ok(row, id);
      const { decidedAt, ...rest } = row;
      assert.deepEqual(rest, { id, kind: id.split(":")[0], title, outcome, detail, target, decidedBy, project, canRestore, ...(id === "proposal:p-issue" ? { posted: true } : {}) }, id);
      assert.equal(new Date(decidedAt!).toISOString(), decidedAt, id);
    }
    assert.equal(history.rows.filter((r) => r.kind === "feedback").length, 1, "the kept report once: neither the owner's own nor one that waits");
    assert.deepEqual([...by.keys()].sort(), wanted.map((w) => w[0]).sort(), "one row for each decision: no row for the accepted candidate's lesson, none for the baseline's groups, none for plain mail");
    assert.deepEqual([by.get("lesson:lessons-paused")!.decidedAt, by.get("activation:activation-paused")!.decidedAt], [DAY(20), DAY(21)]);
    assert.deepEqual(history.rows.map((r) => r.decidedAt), history.rows.map((r) => r.decidedAt).sort().reverse(), "newest first");
  });

  await check("the same group approved again, and an approved removal, are rows of their own under one id", async () => {
    const clean = snapshot();
    skill("one", "Third.");
    approve("skill:claude/one");
    fs.rmSync(at(".claude/skills/one"), { recursive: true });
    await new Promise((done) => setTimeout(done, 5));
    approve("skill:claude/one");
    const rows = (await loadReviewHistory()).rows.filter((r) => r.id === "activation:skill:claude/one");
    assert.deepEqual(rows.map((r) => r.detail), ["Removal approved", "Revision 3 approved", "Revision 2 approved"]);
    assert.equal(new Set(rows.map(key)).size, 3);
    restore(clean);
  });

  await check("every decision has a name of its own in an address: the last one of an item its id alone, an earlier one its time, too", async () => {
    const clean = snapshot();
    skill("one", "Third.");
    approve("skill:claude/one");
    const page = await loadHistoryPage(), id = "activation:skill:claude/one", [last, first] = page.rows.filter((r) => r.id === id);
    assert.deepEqual([page.error, page.partial, page.of, new Set(page.rows.map((r) => r.key)).size], [undefined, [], null, page.rows.length]);
    assert.deepEqual([last!.key, first!.key], [id, `${id}@${first!.decidedAt}`]);
    assert.deepEqual([(await loadDecidedItem(last!.key)).row.detail, (await loadDecidedItem(first!.key)).row.detail], ["Revision 3 approved", "Revision 2 approved"]);
    const [file, ...more] = (await loadDecidedItem(last!.key)).files;
    assert.deepEqual([file!.path, file!.before?.includes("Second."), file!.proposed?.includes("Third."), file!.fault, more.length], ["SKILL.md", true, true, null, 0]);
    const undated = keyed([{ ...last!, decidedAt: DAY(3) }, { ...last!, decidedAt: null }]);
    assert.deepEqual(undated.map((r) => readKey(r.key)), [{ id }, { id, decidedAt: null }]);
    assert.deepEqual(readKey("activation:skill:claude/a@b"), { id: "activation:skill:claude/a@b" });
    const none = await loadDecidedItem("question:Q-nothing");
    assert.deepEqual([none.missing, none.error], [true, undefined]);
    restore(clean);
  });

  await check("a decision that a damaged store may hold isn't called unknown, and the page names the store", async () => {
    const clean = snapshot();
    put(".dodd/proposals/queue.json", "{");
    const [page, item, other] = [await loadHistoryPage(), await loadDecidedItem("proposal:p-task"), await loadDecidedItem("question:Q-nothing")];
    assert.deepEqual([page.partial.map((p) => p.name), page.error, item.missing, Boolean(item.error), other.missing], [["Ideas"], undefined, undefined, true, true]);
    restore(clean);
  });

  await check("a shareable outcome stands in only where the private record is gone, once, and says less", async () => {
    const clean = snapshot();
    assert.ok(fs.existsSync(at(`content/outcomes/decision/${byJob.id.toLowerCase()}.md`)));
    fs.rmSync(at(`.dodd/decisions/${byJob.id}.json`));
    fs.rmSync(at(`.dodd/decisions/${byJob.id}.revs`), { recursive: true });
    for (const end of [".json", ".receipt.json"]) fs.rmSync(at(`.dodd/knowledge-updates/${single.id}${end}`));
    const queueNow = JSON.parse(read(".dodd/lessons/queue.json")) as { items: { cid: string; rejectionOutcome?: { id: string } }[] };
    const receipt = queueNow.items.find((i) => i.cid === "c-no")!.rejectionOutcome!.id;
    put(".dodd/lessons/queue.json", { ...queueNow, items: queueNow.items.filter((i) => i.cid !== "c-no") });
    const { rows, unread } = await loadReviewHistory();
    assert.deepEqual(unread, []);
    assert.equal(rows.length, history.rows.length, "once each, not twice");
    const of = (id: string) => (({ title, outcome, detail, decidedBy, project, canRestore }) => [title, outcome, detail, decidedBy, project, canRestore])(rows.find((r) => r.id === id)!);
    assert.deepEqual(of(`question:${byJob.id}`), ["Run it twice?", "withdrawn", null, null, null, false]);
    assert.deepEqual(of(`update:AA/${single.id}`), ["Applied knowledge update", "applied", null, null, "AA", false]);
    assert.match(String(of(`candidate:${receipt}`)[0]), /^Rejected lesson candidate [0-9a-f]{10}$/);
    restore(clean);
  });

  // ---- reading only
  await check("loading changes no file, and the new files import no function that decides or writes", async () => {
    const before = snapshot();
    await loadReviewHistory();
    assert.equal((await get()).status, 200);
    assert.deepEqual(changed(before, snapshot()), []);
    const READS: Record<string, string[]> = {
      "@dodd/activation": ["listReceipts", "readActivation", "readObject", "stateFile", "Receipt"], "@dodd/core-lib/outcomes": ["readOutcome", "storeFolder", "Outcome"],
      "@dodd/core-lib/inbound-contract": ["parseInboundItemId"], "@/lib/data/inbound-archive": ["asArchivedDecision"],
      "@dodd/lessons": ["activationsFile", "entryProblem", "readActivationState", "readProposals", "readQueue", "shownDigest", "lessonFromCandidate", "ProposalItem", "QueueItem"],
      "@dodd/project-context": ["createProjectContextService"], "@dodd/tasks": ["projectResolver", "readDecisions", "taskResolver", "Task", "Decision"],
      "@dodd/tasks/round-model": ["ROUND_LIMITS", "Round", "RoundQuestion", "isUndecided", "lastDecided", "stateOf"], "@dodd/tasks/rounds": ["getRound", "readRounds", "RoundError", "roundFile"],
      "@dodd/tasks/feedback": ["FeedbackReport", "dashboardAddress", "feedbackTitle", "getFeedback", "readFeedback"],
      "@dodd/ui/document/html": ["CleanHtml"], "@/lib/data/inbound": ["buildInboundFeed"], "@/lib/data/tasks": ["taskStore", "workspaceTimeZone"], "@/lib/data/review-queue": ["askerOf", "jobNames", "sourceOf", "taskOf"],"@/lib/data/review-history": ["loadReviewHistory", "loadReviewHistoryItem", "receiptKey", "rowWith"],
      "@/lib/data/review-asked": ["candidateAsked", "commandLines", "ideaAsked"],
    };
    for (const rel of ["lib/review-history.ts", "lib/feedback-view.ts", "lib/data/review-history.ts", "lib/data/review-asked.ts", "lib/pages/review-history.ts", "app/api/review/history/route.ts", "app/api/review/history/record/route.ts"]) {
      const text = fs.readFileSync(path.join(APP, rel), "utf8");
      let seen = 0;
      for (const [, names, from] of text.matchAll(/^import (?:type )?\{([^}]+)\} from "([^"]+)";$/gm)) {
        seen += 1;
        if (!/^@dodd\/|^@\/lib\/data\//.test(from)) continue;
        for (const name of names.split(",").map((n) => n.trim().replace(/^type /, "").replace(/ as .+$/, ""))) assert.ok(READS[from]?.includes(name), `${rel} imports ${name} from ${from}: not on the list of reads`);
      }
      assert.equal(seen, text.match(/^import .*\{/gm)?.length, `${rel}: every named import was looked at`);
      assert.doesNotMatch(text, /\bimport\(|\brequire\(|\bfetch\(/, rel);
      assert.deepEqual([...text.matchAll(/\bfs\.(\w+)/g)].map((m) => m[1]).filter((n) => !["existsSync", "readdirSync", "readFileSync", "statSync"].includes(n)), [], `${rel}: files are only read`);
      assert.deepEqual([...text.matchAll(/\bservice\.(\w+)|createProjectContextService\([^)]*\)\.(\w+)/g)].map((m) => m[1] ?? m[2]).filter((n) => !["listAllUpdates", "getUpdate"].includes(n!)), [], `${rel}: updates are only read`);
      assert.deepEqual([...text.matchAll(/\bstore\.(\w+)/g)].map((m) => m[1]).filter((n) => !["settings", "list"].includes(n)), [], `${rel}: tasks are only read`);
    }
  });

  // ---- each store damaged in turn
  await check("each damaged store is named without a path, and everything else is still listed", async () => {
    const clean = snapshot();
    const all = history.rows.map((r) => r.id).sort();
    const ofKind = (kind: string) => all.filter((id) => id.startsWith(`${kind}:`));
    const cases: [string, string, string[], () => void][] = [
      ["question", `The question ${byTask.id} can't be shown: its file can't be read.`, [`question:${byTask.id}`], () => put(`.dodd/decisions/${byTask.id}.json`, "{")],
      ["question", "The shared decision outcomes can't be read.", [], () => { fs.renameSync(at("content/outcomes/decision"), at("content/outcomes/kept")); put("content/outcomes/decision", "x"); }],
      ["question", "1 shared decision outcome can't be read.", [], () => put("content/outcomes/decision/q-broken.md", "x")],
      ["candidate", "The lesson candidates can't be read.", ofKind("candidate"), () => put(".dodd/lessons/queue.json", "{")],
      ["lesson", "The lesson approvals can't be read.", ofKind("lesson"), () => put(".dodd/lessons/activations.json", "{")],
      ["proposal", "The ideas from sessions can't be read.", ofKind("proposal"), () => put(".dodd/proposals/queue.json", "{")],
      ["activation", "The approvals of skills, checks and apps can't be read.", ofKind("activation"), () => put(path.relative(workspace, activation.stateFile(workspace)), "{")],
      ["update", "1 decided knowledge update can't be read.", [`update:AA/${single.id}`], () => put(`.dodd/knowledge-updates/${single.id}.json`, "{")],
      ["update", "Which applied updates can be restored can't be checked.", [], () => put("project-context.yaml", "version: [")],
      ["inbound", "The Inbound archive can't be read.", ofKind("inbound"), () => put(".dodd/inbound/archive.json", "{")],
      ["feedback", `The feedback report ${keptReport} can't be shown: it is damaged or from a newer Dodd.`, [`feedback:${keptReport}`], () => put(`.dodd/feedback/${keptReport}/report.json`, "{")],
      ["feedback", `The feedback report ${waits} can't be shown: it is damaged or from a newer Dodd.`, [], () => put(`.dodd/feedback/${waits}/report.json`, "{")],
      ["feedback", "The feedback reports can't be read.", ofKind("feedback"), () => { fs.rmSync(at(".dodd/feedback"), { recursive: true }); put(".dodd/feedback", "in the way"); }],
      // What the archive recorded stands in for the rows the feed can't send.
      ["inbound", "The feed can't be read.", [], () => put(".dodd/cache/feed.json", "{")],
    ];
    for (const [source, reason, lost, breakIt] of cases) {
      breakIt();
      const q = await loadReviewHistory();
      assert.deepEqual(q.unread, [{ source, reason }], reason);
      assert.equal(q.partial, true, reason);
      // Without the queue nothing says that an Accept approved its lesson, so that approval is a row of its own.
      const gained = reason === "The lesson candidates can't be read." ? ["lesson:check-the-port-first"] : [];
      assert.deepEqual(q.rows.map((r) => r.id).sort(), [...all.filter((id) => !lost.includes(id)), ...gained].sort(), reason);
      assert.doesNotMatch(JSON.stringify(q.unread), /[A-Za-z]:[\\/]|\/(?:tmp|var|home|Users)\//);
      const other = await loadReviewHistory({ kind: [source === "question" ? "update" : "question"] });
      assert.deepEqual([other.partial, other.unread], [false, []], `${reason}: another kind is whole`);
      if (fs.existsSync(at("content/outcomes/kept"))) { fs.rmSync(at("content/outcomes/decision")); fs.renameSync(at("content/outcomes/kept"), at("content/outcomes/decision")); }
      restore(clean);
    }
    assert.deepEqual((await loadReviewHistory()).rows.map((r) => r.id).sort(), all);
  });

  // ---- the archive records what a row asked, and one item is read by its address
  await check("what an archived row asked is recorded from the item, never from the request, and listed once, also after its source stops sending it", async () => {
    const clean = snapshot();
    type Entry = { decision?: object };
    const archive = () => JSON.parse(read(".dodd/inbound/archive.json")) as Record<string, Entry>;
    const recorded = { label: "Approve", title: "Approve the deploy", source: "The feed" };
    assert.deepEqual([archive()["feed:deploy-1"].decision, archive()["feed:mail-1"].decision], [recorded, null]);
    const forged = { label: "Forged", title: "Forged", source: "Forged" };
    await send({ path: "/api/inbound/archive", body: { source: "feed", key: "mail-1", archived: true, activityAt: DAY(9), decision: forged } });
    assert.deepEqual([archive()["feed:deploy-1"].decision, archive()["feed:mail-1"].decision], [recorded, null]);
    await send({ path: "/api/inbound/archive", body: { source: "feed", key: "deploy-1", archived: false, previous: { archivedAt: DAY(12), activityAt: DAY(9), decision: forged } } });
    assert.equal("decision" in archive()["feed:deploy-1"], false, "times the server didn't keep bring no question with them");
    await send({ path: "/api/inbound/archive", body: { source: "feed", key: "deploy-1", archived: true, activityAt: DAY(9) } });

    const listed = async () => (await loadReviewHistory()).rows.filter((r) => r.kind === "inbound");
    const whileSent = await listed();
    assert.equal(whileSent.length, 1, "once, though both the source and the archive know it");
    put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: [] });
    assert.deepEqual(await listed(), [{ ...whileSent[0], target: { label: "The feed", href: "/inbound?tab=feed" } }]);
    // Archiving it again when the source says nothing keeps what was recorded.
    await send({ path: "/api/inbound/archive", body: { source: "feed", key: "deploy-1", archived: true, activityAt: DAY(9) } });
    assert.deepEqual(archive()["feed:deploy-1"].decision, recorded);
    // An entry an older Dodd wrote records nothing: it is listed only while the source sends the row.
    put(".dodd/inbound/archive.json", { "feed:deploy-1": { archivedAt: DAY(12), activityAt: DAY(9) } });
    assert.deepEqual([await listed(), (await loadReviewHistory()).unread], [[], []]);
    restore(clean);
  });

  await check("a round of questions is one row from its first answer on, with every question in its panel", async () => {
    const clean = snapshot();
    const by = { kind: "session", ref: "someone" }, q = (id: string, more: object = {}) => ({ id, question: "Which way?", kind: "one", options: [{ label: "Left" }, { label: "Right" }], ...more });
    const round = (id: string, questions: object[], more: object = {}) => put(`.dodd/decisions/${id}.json`, { schema: 1, id, title: `About ${id}`, settles: "Which **way** it goes.", asked_by: by, created: DAY(1), questions, ...more });
    const answer = (n: number, more: object = {}) => ({ answer: { choices: ["Left"], at: DAY(n), by: "me", ...more } }), taken = (n: number, who: string, reason: string) => ({ at: DAY(n), reason, by: who });
    round("R-part00", [q("1", answer(4, { note: "For now", read: { at: DAY(5), by: "codex" } })), q("2", { withdrawn: taken(6, "agent", "Settled elsewhere") }), q("3"), q("4", { talk: [{ by: "me", text: "Why?", at: DAY(7) }] })], { project: "BB" });
    round("R-task00", [q("1", { kind: "text", options: undefined, answer: { text: "My words", at: DAY(3), by: "me" } })], { asked_by: { kind: "task", ref: asking.id }, created: new Date().toISOString() });
    round("R-dropped", [q("1", { withdrawn: taken(8, "me", "No longer needed") })], { withdrawn: taken(8, "me", "No longer needed") });
    round("R-byagent", [q("1", { withdrawn: taken(2, "agent", "First") }), q("2", { withdrawn: taken(9, "agent", "Last") })]);
    round("R-waits0", [q("1"), q("2", { withdrawn: taken(2, "agent", "Doubled") }), q("3", { talk: [{ by: "me", text: "Why?", at: DAY(3) }] })]);
    const { rows, unread } = await loadReviewHistory({ kind: ["round"] });
    assert.deepEqual(unread, []);
    const page = (id: string) => ({ label: "Open its page", href: `/review/round/${id}` });
    assert.deepEqual(rows.map((r) => [r.id, r.title, r.outcome, r.detail, r.decidedBy, r.decidedAt, r.project, r.target]), [
      ["round:R-byagent", "About R-byagent", "withdrawn", "Last", "agent", DAY(9), null, page("R-byagent")],
      ["round:R-dropped", "About R-dropped", "withdrawn", "No longer needed", "me", DAY(8), null, page("R-dropped")],
      ["round:R-part00", "About R-part00", "answered", "1 of 4 answered, 1 withdrawn, 2 still open", null, DAY(6), "BB", page("R-part00")],
      ["round:R-task00", "About R-task00", "answered", "1 of 1 answered", "me", DAY(3), "AA", page("R-task00")],
    ], "one that only waits, with a note or a question taken back, isn't decided");
    // The owner's own later answer or withdrawal names the owner; an agent's withdrawal after an answer names nobody.
    const { roundRow } = await import("../lib/review-history");
    const by2 = (...questions: object[]) => roundRow({ schema: 1, id: "R-by0000", title: "T", settles: "S", agent: "codex", asked_by: by, created: DAY(1), questions } as never, null)!.decidedBy;
    assert.deepEqual([by2(q("1", answer(4)), q("2", { withdrawn: taken(6, "me", "No") })), by2(q("1", answer(7)), q("2", { withdrawn: taken(6, "agent", "No") })), by2(q("1", answer(4)), q("2", { withdrawn: taken(6, "agent", "No") }))], ["me", "me", null]);
    // Under what waits stand the last decisions: a round that still waits is told once, there.
    const soon = { answer: { choices: ["Left"], at: new Date(Date.now() + 60_000).toISOString(), by: "me" } }, { loadRecentDecisions } = await import("../lib/pages/review-history");
    round("R-half00", [q("1", soon), q("2")]);
    round("R-whole0", [q("1", soon)]);
    const all = (await loadReviewHistory({ kind: ["round"] })).rows.map((r) => r.id), last = (await loadRecentDecisions()).rows.map((r) => r.id);
    assert.deepEqual([all.includes("round:R-half00"), last.includes("round:R-half00"), last[0], last.length], [true, false, "round:R-whole0", 5]);
    for (const id of ["R-half00", "R-whole0"]) fs.rmSync(at(`.dodd/decisions/${id}.json`));
    const part = (await loadReviewHistoryItem("round:R-part00"))!;
    assert.deepEqual([part.summary, part.gone, part.askedBy?.kind], ["Which **way** it goes.", null, "session"]);
    assert.deepEqual(part.texts.map((t) => [t.label, t.value]), [
      ["1. Which way?", "Left\nNote: For now\nAn agent has read this answer."], ["2. Which way?", "Withdrawn: Settled elsewhere"],
      ["3. Which way?", "Not answered yet."], ["4. Which way?", "Not answered yet, it is being discussed."],
    ]);
    const ofTask = (await loadReviewHistoryItem("round:R-task00"))!;
    assert.deepEqual([ofTask.texts[0]!.value, ofTask.facts.map((f) => f.value)], ["My words\nNo agent has read this answer yet.", ["Which port"]]);
    const { renamedItem } = await import("../lib/pages/review-links");
    const leads = (query: object) => renamedItem(new URLSearchParams({ item: "round:R-part00", ...query }));
    assert.deepEqual([leads({}), leads({ tab: "history" })], ["/review/round/R-part00", null], "the history opens it in its panel");

    // A damaged one is named, the others stay, and it is back once its file is repaired in place.
    const file = at(".dodd/decisions/R-dropped.json"), kept = fs.readFileSync(file);
    fs.writeFileSync(file, "{");
    const broken = await loadReviewHistory({ kind: ["round"] });
    assert.deepEqual([broken.rows.length, broken.unread], [3, [{ source: "round", reason: "The round R-dropped can't be shown: .dodd/decisions/R-dropped.json is damaged: it is no JSON." }]]);
    await assert.rejects(loadReviewHistoryItem("round:R-dropped"), /R-dropped can't be shown/);
    assert.equal(await loadReviewHistoryItem("round:R-nothing"), null, "a reason about another round says nothing about this one");
    fs.writeFileSync(file, kept);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    assert.equal((await loadReviewHistory({ kind: ["round"] })).rows.length, 4);
    restore(clean);
  });

  await check("one decided item by its address: its texts and applied files, or why they are gone", async () => {
    const clean = snapshot();
    const item = async (id: string, when?: string) => (await loadReviewHistoryItem(id, when))!;
    const panel = async (id: string) => (({ row, askedBy: _from, revision: _of, ...rest }) => (assert.equal(row.id, id), rest))(await item(id));
    const none = { summary: null, facts: [], texts: [], restore: null, sent: null, files: null, gone: null }, said = (label: string, value: string) => ({ label, value, code: false });
    const { restore: offer, ...two } = await panel(`update:BB/${set.id}`);
    assert.deepEqual([offer?.action, offer?.project, offer?.proposalId], ["propose-related-restore", "BB", set.id]);
    assert.deepEqual({ ...two, restore: null }, { ...none, summary: "Two notes", files: ["b-one", "b-two"].map((n) => ({ path: `projects/bb/${n}.md`, before: BASE_TEXT, after: NEXT })) });
    assert.deepEqual(await panel(`question:${byTask.id}`), { ...none, facts: [{ label: "Task", value: "Which port", href: `/tasks?task=${asking.id}` }], texts: [said("Answer", "Yes")] });
    assert.deepEqual((await panel(`question:${byJob.id}`)).texts, [said("Why it was withdrawn", "dismissed in Review")]);
    assert.deepEqual((await panel("candidate:c-no")).texts, [said("Reason", "Not now")]);
    assert.deepEqual((await panel("proposal:p-reject")).texts, [said("Reason", "Not now")]);
    assert.deepEqual(await panel("candidate:c-take"), { ...none, summary: "## Lesson\n\nCheck the port first, always." });
    const sentAs = (cid: string, as: string) => ({ cid, as, expectedSent: lessons.shownDigest("sent-proposal", lessons.readProposals(workspace).items.find((i) => i.cid === cid)!), advised: null });
    assert.deepEqual(await panel("proposal:p-task"), { ...none, summary: "Idea task.", sent: sentAs("p-task", "task") });
    for (const cid of ["p-merge", "p-lesson", "p-reject", "p-done"]) assert.equal((await panel(`proposal:${cid}`)).sent, null, `${cid} was not sent, or is done`);
    // The whole approved lesson, and that there is nothing to compare it with.
    const beta = read("content/vault/lessons/beta/README.md");
    assert.deepEqual(await panel("lesson:beta"), { ...none, summary: "Summary for beta.", texts: [{ label: "The lesson as approved", value: beta, code: true }], gone: "A version from before this approval isn't kept." });
    assert.deepEqual(await panel("lesson:lessons-paused"), none);
    // Under Waiting, such an address leads to what was decided, not to "Not found".
    const { loadOpenedItem } = await import("../lib/pages/review");
    for (const [id, at] of [["lesson:lessons-paused", DAY(20)], ["activation:activation-paused", DAY(21)]] as const) {
      const opened = await loadOpenedItem(id);
      assert.deepEqual([opened.missing, opened.item, opened.decided, opened.past?.id], [undefined, null, { at }, id]);
    }
    assert.equal((await loadOpenedItem("lesson:never-there")).missing, true);
    // Both texts of an idea and of a candidate, as while they waited.
    const more = (file: string, cid: string, change: (item: { draft: Record<string, unknown>; outcome?: object }) => void) => { const q = JSON.parse(read(file)); change(q.items.find((i: { cid: string }) => i.cid === cid)); put(file, q); };
    more(".dodd/proposals/queue.json", "p-done", (i) => { i.draft.detail = "The longer case."; i.outcome = { note: "Built in June.", ref: "#4711" }; });
    more(".dodd/lessons/queue.json", "c-no", (i) => { i.draft.detail = "How to guess."; });
    assert.deepEqual(await panel("proposal:p-done"), { ...none, summary: "Idea done.\n\nThe longer case.", texts: [said("Reason", "Built in June."), said("Where it is built", "#4711")] });
    assert.equal((await panel("candidate:c-no")).summary, "Guess the port, always.\n\n## Lesson\n\nHow to guess.");
    assert.deepEqual(await panel("inbound:feed/deploy-1"), none);
    const approved = async (id: string) => (await item(id)).files!.map((f) => [f.path, /First\.|Second\./.exec(f.before ?? "")?.[0], /First\.|Second\./.exec(f.after ?? "")?.[0]]);
    assert.deepEqual(await approved("activation:skill:claude/two"), [["SKILL.md", "First.", "Second."]]);
    assert.deepEqual(await approved("activation:skill:claude/two|restore"), [["SKILL.md", "Second.", "First."]]);
    assert.deepEqual((await item("activation:check:AA/main")).files, [{ path: "Commands", before: null, after: "verify: pnpm test\n" }]);
    assert.deepEqual((await panel("activation:activation-paused")), { ...none, gone: "No single change is kept for this approval." });

    // Who it came from, as while it waited, and only where its store keeps that.
    const from = async (id: string) => (({ askedBy }) => askedBy && [askedBy.kind, askedBy.label, askedBy.href])(await item(id));
    assert.deepEqual(await from(`question:${byTask.id}`), ["task", asking.key ?? asking.id, `/tasks?task=${asking.id}`]);
    // A task asked by its key, and by its id in lower case, is the same task.
    for (const [id, ref, task_id] of [["Q-bykey001", asking.key ?? asking.id, asking.id], ["Q-bylow001", asking.id.toLowerCase(), undefined]] as const) {
      put(`.dodd/decisions/${id}.json`, { id, question: "Which way?", options: ["Yes", "No"], allow_other: false, asked_by: { kind: "task", ref }, task_id, created: new Date().toISOString(), answer: { choice: "Yes", at: new Date().toISOString() } });
      assert.deepEqual(await from(`question:${id}`), ["task", asking.key ?? asking.id, `/tasks?task=${asking.id}`], ref);
      fs.rmSync(at(`.dodd/decisions/${id}.json`));
    }
    // Without the time it was asked, or with a task made later, its answer goes into no task, so none is named as found.
    for (const [id, created] of [["Q-notime01", undefined], ["Q-before01", "2020-01-01T00:00:00.000Z"]] as const) {
      put(`.dodd/decisions/${id}.json`, { id, question: "Which way?", options: ["Yes", "No"], allow_other: false, asked_by: { kind: "task", ref: asking.id }, created, answer: { choice: "Yes", at: new Date().toISOString() } });
      assert.deepEqual(await from(`question:${id}`), ["task", asking.id, null], id);
      assert.deepEqual((({ target, project }) => [target, project])((await loadReviewHistory()).rows.find((r) => r.id === `question:${id}`)!), [null, null], `${id}: its row in the list says the same`);
      fs.rmSync(at(`.dodd/decisions/${id}.json`));
    }
    assert.deepEqual(await from(`question:${byJob.id}`), ["source", "nightly", null]);
    assert.deepEqual(await from("candidate:c-take"), ["session", "x", null]);
    assert.deepEqual((await from("proposal:p-reject"))?.[1], "dodd-improve");
    assert.deepEqual(await from(`feedback:${keptReport}`), ["agent", "An agent", null]);
    for (const id of [`update:AA/${single.id}`, "lesson:beta", "activation:skill:claude/two"]) assert.equal(await from(id), null, id);
    assert.deepEqual(await from("inbound:feed/deploy-1"), ["source", "The feed", "/inbound?tab=feed"]);
    // What the store keeps about a revision; a kind whose store keeps nothing has no such lines.
    const lines = async (id: string) => (await item(id)).revision.map((r) => r.label);
    assert.deepEqual(await lines(`update:AA/${single.id}`), ["Update", "Proposed", "File"]);
    assert.deepEqual(await lines(`update:BB/${set.id}`), ["Update", "Proposed", "Files"]);
    assert.deepEqual((await item("activation:skill:claude/two")).revision, [{ label: "Revision", value: "2" }]);
    assert.deepEqual(await lines(`question:${byTask.id}`), []);
    // Only an idea that was sent as an issue was posted where others read it.
    assert.deepEqual((await loadReviewHistory()).rows.filter((r) => r.posted).map((r) => r.id), ["proposal:p-issue"]);
    const older = (await item("activation:skill:claude/one")).row;
    skill("one", "Third.");
    approve("skill:claude/one");
    assert.equal((await item(older.id)).row.detail, "Revision 3 approved", "without a time: the latest");
    assert.equal((await item(older.id, older.decidedAt!)).row.detail, "Revision 2 approved");
    // The History of 0.65.0 named an approval by its receipt.
    const { loadDecidedItem, receiptHref, sharedHref } = await import("../lib/pages/review-history");
    const link = (id: string) => receiptHref(new URLSearchParams({ tab: "history", item: `activation-receipt:${id}` })), to = (key: string) => `/review?${new URLSearchParams({ tab: "history", item: key })}`;
    // Accept approved its lesson too, so the lesson's own address leads to the candidate.
    const shared = (item: string) => sharedHref(new URLSearchParams({ tab: "history", item }));
    assert.deepEqual([shared("lesson:check-the-port-first"), shared("lesson:beta"), shared("candidate:c-take"), sharedHref(new URLSearchParams({ item: "lesson:check-the-port-first" }))], [to("candidate:c-take"), null, null, null]);
    const receipts = activation.listReceipts(workspace), of = (group: string, action: string) => receipts.filter((r) => r.group === group && r.action === action);
    const [last, first] = of("skill:claude/one", "approve"), [back1] = of("skill:claude/two", "restore");
    assert.deepEqual([link(last!.id), link(first!.id), link(back1!.id)], [to("activation:skill:claude/one"), to(`activation:skill:claude/one@${older.decidedAt}`), to("activation:skill:claude/two|restore")]);
    assert.equal((await loadDecidedItem(`activation-receipt:${first!.id}`)).row.detail, "Revision 2 approved");
    assert.deepEqual([link("nothing"), (await loadDecidedItem("activation-receipt:nothing")).missing, receiptHref(new URLSearchParams({ item: "question:Q-1" }))], [null, true, null]);
    const state = path.relative(workspace, activation.stateFile(workspace)).replaceAll("\\", "/"), whole = read(state);
    put(state, "{");
    assert.deepEqual([link(last!.id), (await loadDecidedItem(`activation-receipt:${last!.id}`)).error?.reason], [null, "The approvals of skills, checks and apps can't be read."]);
    put(state, whole);

    assert.deepEqual([await loadReviewHistoryItem(older.id, DAY(1)), await loadReviewHistoryItem("question:Q-nothing"), await loadReviewHistoryItem("nothing")], [null, null, null]);

    for (const end of [".json", ".receipt.json"]) fs.rmSync(at(`.dodd/knowledge-updates/${single.id}${end}`));
    assert.deepEqual(await panel(`update:AA/${single.id}`), { ...none, gone: "The record of this decision is gone: only its outcome is kept." });
    const before = snapshot();
    await item(`update:BB/${set.id}`);
    assert.deepEqual(changed(before, snapshot()), []);
    restore(clean);
  });

  await check("an idea with its issue or task is closed from its panel, and then says where it was built", async () => {
    const clean = snapshot(), before = history.rows.length;
    for (const [cid, target] of [["p-issue", { label: "Issue", href: "https://github.com/o/r/issues/1" }], ["p-task", { label: taskMade.key ?? taskMade.id, href: `/tasks?task=${taskMade.id}` }]] as const) {
      lessons.suggestProposal(workspace, cid, { action: "done", note: "Built in #12.", by: "a review" });
      const { sent } = (await loadReviewHistoryItem(`proposal:${cid}`))!;
      assert.deepEqual(sent!.advised, { label: "Already done", note: "Built in #12." }, "what the monthly review advises for it");
      await send({ path: "/api/proposals", body: { cid, action: "done", note: "Release 0.66.0", expectedSent: sent!.expectedSent } });
      const { row, texts, sent: left } = (await loadReviewHistoryItem(`proposal:${cid}`))!;
      assert.deepEqual([row.outcome, row.detail, row.target, texts, left], ["done", "Release 0.66.0", target, [{ label: "Where it was built", value: "Release 0.66.0", code: false }], null]);
    }
    assert.equal((await loadReviewHistory()).rows.length, before, "the same idea, not a second row");
    assert.equal(store.list().find((t) => t.id === taskMade.id)!.status, taskMade.status, "the task stays as it is");
    restore(clean);
  });

  // ---- what the second review found
  const feedRows = (rows: object[]) => put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows });
  const feedRow = (key: string, more: object = {}) => ({ source: "feed", srcLabel: "The feed", type: "x", key, title: `Row ${key}`, age_iso: DAY(1), ...more });
  const asks = (label: string) => ({ decision: { kind: "approval", label } });
  const archiveFile = ".dodd/inbound/archive.json";
  type Kept = { archivedAt: string; activityAt: string | null; decision?: unknown };
  const kept = (key: string) => (JSON.parse(read(archiveFile)) as Record<string, Kept>)[`feed:${key}`];
  const { POST: archiveRoute } = await import("../app/api/inbound/archive/route");
  const click = async (key: string, more: object = {}) => {
    const r = await archiveRoute(new Request(`http://${HOST}/api/inbound/archive`, { method: "POST", headers: BROWSER, body: JSON.stringify({ source: "feed", key, archived: true, activityAt: DAY(1), ...more }) }));
    return { status: r.status, body: await r.json() as { error?: string; previous?: Kept | null } };
  };
  const inbound = async () => {
    const q = await loadReviewHistory({ kind: ["inbound"] });
    return { titles: q.rows.map((r) => r.title), unread: q.unread.map((u) => u.reason) };
  };
  /** Its own empty archive, and the workspace as it was afterwards. */
  const alone = async (run: (clean: Snapshot) => Promise<void>) => {
    const clean = snapshot();
    put(archiveFile, {});
    try {
      await run(clean);
    } finally {
      restore(clean);
    }
  };

  await check("Undo brings back the entry as it was, without reading the source, whatever the row asks by then", () => alone(async () => {
    for (const second of [{ title: "Plain news" }, { title: "Delete the database?", ...asks("Delete") }]) {
      put(archiveFile, {});
      feedRows([feedRow("a", { title: "Approve release 1", ...asks("Approve") })]);
      await click("a");
      const first = kept("a");
      feedRows([feedRow("a", { ...second, age_iso: DAY(5) })]); // it came back and asks something else
      const again = await click("a", { activityAt: DAY(5) });
      feedRows([]);
      await click("a", { archived: false, previous: again.body.previous });
      assert.deepEqual([kept("a"), await inbound()], [first, { titles: ["Approve release 1"], unread: [] }], second.title);
    }
    // After a second archive, each Undo takes one step back.
    put(archiveFile, {});
    const entries: Kept[] = [], answers: (Kept | null | undefined)[] = [];
    for (const [n, title] of ["One", "Two", "Three"].entries()) {
      feedRows([feedRow("a", { title, age_iso: DAY(n + 1), ...asks("Approve") })]);
      answers.push((await click("a", { activityAt: DAY(n + 1) })).body.previous);
      entries.push(JSON.parse(JSON.stringify(kept("a"))) as Kept);
    }
    for (const n of [2, 1]) {
      await click("a", { archived: false, previous: answers[n] });
      assert.deepEqual(kept("a"), entries[n - 1], `Undo of archive ${n + 1}`);
    }
  }));

  await check("a row that couldn't be read is marked, and counted once its source no longer sends it; routine mail marked later isn't a decision", () => alone(async () => {
    put(".dodd/cache/feed.json", "{");
    await click("a");
    await click("b");
    assert.deepEqual([kept("a").decision, kept("b").decision], ["unknown", "unknown"]);
    feedRows([feedRow("a", asks("Approve"))]);
    assert.deepEqual(await inbound(), { titles: ["Row a"], unread: ["1 archived row couldn't be read when it was archived: whether it asked for a decision isn't known."] });
    feedRows([]);
    assert.deepEqual(await inbound(), { titles: [], unread: ["2 archived rows couldn't be read when they were archived: whether they asked for a decision isn't known."] });
    put(archiveFile, {});
    feedRows([feedRow("c")]);
    await click("c");
    feedRows([feedRow("c", asks("Approve"))]); // marked afterwards, with no new activity
    assert.deepEqual(await inbound(), { titles: [], unread: [] });
    // Unreadable at the second click: what was recorded stays while the row is the same one, not after new activity.
    feedRows([feedRow("d", asks("Approve"))]);
    await click("d");
    put(".dodd/cache/feed.json", "{");
    await click("d");
    assert.equal((kept("d").decision as { title: string }).title, "Row d");
    await click("d", { activityAt: DAY(5) });
    assert.equal(kept("d").decision, "unknown");
  }));

  await check("a damaged archive file is left as it is, and one broken entry stops nothing", () => alone(async () => {
    feedRows([feedRow("a", asks("Approve"))]);
    put(archiveFile, "{ torn");
    // Under Waiting, an address that only the archive could know says why it can't be found, not that it isn't there.
    const { loadOpenedItem } = await import("../lib/pages/review");
    const lost = await loadOpenedItem("inbound:feed/no-longer-sent");
    assert.deepEqual([lost.missing, lost.error?.reason], [undefined, "The Inbound archive can't be read."]);
    for (const more of [{}, { archived: false }]) {
      const refused = await click("a", more);
      assert.deepEqual([refused.status, /can't be read, so nothing was changed/.test(refused.body.error!), read(archiveFile)], [409, true, "{ torn"]);
    }
    const broken = { "feed:x": null, "feed:y": "text", "feed:z": { archivedAt: 5 } };
    put(archiveFile, broken);
    assert.equal((await click("a")).status, 200);
    const now = JSON.parse(read(archiveFile)) as Record<string, unknown>;
    assert.deepEqual([now["feed:x"], now["feed:y"], now["feed:z"], Object.keys(now).length], [null, "text", { archivedAt: 5 }, 4]);
    assert.deepEqual(await inbound(), { titles: ["Row a"], unread: [] });
    fs.rmSync(at(archiveFile));
    assert.equal((await click("a")).status, 200, "a missing file is normal");
  }));

  await check("a restore is offered only where a file differs from its old text, and pressing it makes an update that waits", () => alone(async () => {
    const offerOf = async (id: string) => (await loadReviewHistoryItem(id))!.restore;
    assert.equal(await offerOf(`update:AA/${back.id}`), null, "its file holds the old text again");
    const before = snapshot();
    for (const id of [`update:AA/${single.id}`, `update:BB/${set.id}`]) {
      const { action, project, proposalId, expectedDigest } = (await offerOf(id))!;
      const made = await send({ path: "/api/knowledge-updates", body: { action, project, proposalId, expectedDigest, reason: "Too early" } });
      const waits = (await loadReviewQueue()).items.find((i) => i.id === `update:${project}/${String(made.id)}`);
      assert.equal(waits?.decidable, true, id);
    }
    assert.deepEqual(changed(before, snapshot()).filter((f) => f.startsWith("content/projects/")), [], "no file is put back by asking");
  }));

  await check("an update that an agent applied says so, and can be put back", () => alone(async () => {
    const text = "# Agent notes\n", source = { id: "by-agent", path: "projects/aa/by-agent.md", owner: "AA" };
    put(`content/${source.path}`, text); put("project-context.yaml", { version: 1, sources: [...sources, source], projects: {} });
    const made = context.proposeUpdate({ project: "AA", sourceId: source.id, expectedDigest: hash(text), text: `${text}Corrected.\n`, reason: "By an agent" });
    context.applyUpdate({ project: "AA", proposalId: made.id, reviewedDigest: made.nextDigest, confirmed: true, decidedBy: "agent" });
    const { row, restore } = (await loadReviewHistoryItem(`update:AA/${made.id}`))!;
    assert.deepEqual([row.outcome, row.decidedBy, row.canRestore, restore?.action], ["applied", "agent", true, "restore"]);
  }));

  await check("an applied update beyond the limits of a search offers no restore and says why; its file in the registry brings it back", () => alone(async () => {
    // A search finds the README.md of a folder by its head.
    const far = { id: "far", path: "projects/orbit/README.md", owner: "AA" }, text = "---\nproject: AA\n---\n# Notes\n";
    const registry = (listed: typeof sources) => put("project-context.yaml", { version: 1, sources: listed, projects: {}, discover: { frontmatter: true } });
    put(`content/${far.path}`, text); registry([...sources, far]);
    const made = context.proposeUpdate({ project: "AA", sourceId: "far", expectedDigest: hash(text), text: `${text}Added.\n`, reason: "Far" });
    context.applyUpdate({ project: "AA", proposalId: made.id, reviewedDigest: made.nextDigest, confirmed: true });
    const id = `update:AA/${made.id}`, seen = async () => { const { restore: offer, gone, files, row } = (await loadReviewHistoryItem(id))!; return [offer?.action ?? null, gone, files?.length, row.canRestore]; };
    registry(sources);
    assert.deepEqual(await seen(), ["restore", null, 1, true], "found by its own head");
    // Sorted before projects/, so one search takes these first. Nothing that the kept list depends on changes: it is decided as the item is opened.
    for (let i = 0; i < 2010; i++) put(`content/missions/m-${i}/README.md`, "---\nproject: AA\n---\n# Filler\n");
    const [offer, why, ...rest] = await seen();
    assert.deepEqual([offer, rest], [null, [1, true]]);
    assert.match(String(why), /^A restore can't be proposed: the workspace has more files than one search looks through.* List its files in project-context\.yaml, and it can\.$/);
    registry([...sources, far]);
    assert.deepEqual(await seen(), ["restore", null, 1, true], "what the sentence says helps");
    put(`content/${far.path}`, text + "- A long line of notes.\n".repeat(1000));
    assert.deepEqual(await seen(), [null, 'A restore can\'t be proposed: the change back of "projects/orbit/README.md" is longer than a review shows. Put its old text back by hand.', 1, true]);
    fs.rmSync(at(`content/${far.path}`));
    assert.deepEqual(await seen(), [null, "A restore can't be proposed: a file or a project of this update can't be read here now.", 1, false], "a deleted file is said, too");
  }));

  await check("a question leads to its job while there is one, also when only the job came or went since the list was read", () => alone(async () => {
    const jobs = ["nightly", "folder/nightly"].map((ref, i) => {
      put(`.dodd/decisions/Q-job000${i}.json`, { id: `Q-job000${i}`, question: "Again?", options: ["Yes", "No"], allow_other: true, asked_by: { kind: "job", ref }, created: DAY(1), answer: { choice: `${"Long answer. ".repeat(40)}needle`, at: DAY(2) } });
      return `question:Q-job000${i}`;
    });
    age();
    const seen = async () => {
      const { rows } = await loadReviewHistory(), page = (await loadHistoryPage()).rows;
      // What the row cuts off is found all the same, by the route and by the page.
      assert.deepEqual((await loadReviewHistory({ q: "NEEDLE" })).rows.map((r) => r.id).sort(), [...jobs].sort());
      for (const id of jobs) assert.match(page.find((r) => r.id === id)!.words ?? "", /needle$/);
      return Promise.all(jobs.map(async (id) => [rows.find((r) => r.id === id)!.target, (await loadReviewHistoryItem(id))!.askedBy!.href]));
    };
    const none = [null, null], there = [{ label: "nightly", href: "/system?job=nightly" }, "/system?job=nightly"];
    assert.deepEqual(await seen(), [none, none], "no such job");
    put("mods/night/dodd.module.yaml", "name: night\n");
    put("mods/night/jobs/nightly/run.mjs", "");
    put("mods/night/jobs/nightly/config.yaml", 'name: nightly\ndescription: Made up.\nfrequency: daily\ntime: "03:00"\ntimezone: UTC\ndisplay: { name: "Nightly", label: "N", color: "#22d3ee" }\nrunner: node\nexec:\n  command: node\n  args: ["run.mjs"]\n  base: job\nallowedTools: []\nmodel: none\ntimeoutMin: 5\nenabled: false\nmanagedBy: jobs\ningestsExternalContent: false\noutput: ops-runs/nightly.md\n');
    assert.deepEqual(await seen(), [there, there], "it came");
    fs.rmSync(at("mods/night"), { recursive: true });
    assert.deepEqual(await seen(), [none, none], "it went");
  }));

  await check("the panel gives a question's whole answer, and q finds what the row cut off", () => alone(async () => {
    const answer = `${"Long answer. ".repeat(40)}needle`;
    put(".dodd/decisions/Q-long0001.json", { id: "Q-long0001", question: "How long?", options: ["Yes", "No"], allow_other: true, context: "Some context.", asked_by: { kind: "job", ref: "nightly" }, created: DAY(1), answer: { choice: answer, note: "And a note.", at: DAY(2) } });
    const found = await loadReviewHistory({ q: "NEEDLE" });
    assert.deepEqual(found.rows.map((r) => [r.id, r.detail!.includes("needle")]), [["question:Q-long0001", false]]);
    const whole = (await loadReviewHistoryItem("question:Q-long0001"))!;
    assert.deepEqual([whole.summary, whole.texts.map((t) => [t.label, t.value])], ["Some context.", [["Answer", answer], ["Note", "And a note."]]]);
    const why = "y".repeat(800), items = JSON.parse(read(".dodd/proposals/queue.json")) as { items: { cid: string; outcome?: { note?: string } }[] };
    items.items.find((i) => i.cid === "p-reject")!.outcome!.note = why;
    put(".dodd/proposals/queue.json", items);
    assert.equal((await loadReviewHistoryItem("proposal:p-reject"))!.texts[0]!.value, why);
  }));

  await check("files that can't be shown are never silently missing, also when the record breaks after it was listed", () => alone(async () => {
    const record = `.dodd/knowledge-updates/${single.id}.json`;
    age();
    await loadReviewHistory();
    const whole = JSON.parse(read(record)) as { before?: string; after?: string };
    const gone = async (id: string) => (({ files, gone: why }) => [files, why])((await loadReviewHistoryItem(id))!);
    fs.writeFileSync(at(record), "{"); // in place: the listed row is still there
    assert.deepEqual(await gone(`update:AA/${single.id}`), [null, "The record of this update can't be read."]);
    delete whole.before;
    fs.writeFileSync(at(record), JSON.stringify(whole));
    assert.deepEqual(await gone(`update:AA/${single.id}`), [null, "The record of this update doesn't hold the text of its files."]);
    // The approved text of the first revision is gone from activation's store.
    for (const rel of snapshot().keys()) if (rel.startsWith(".dodd/activation/") && read(rel).includes("First.")) fs.rmSync(at(rel));
    assert.deepEqual(await gone("activation:skill:claude/two"), [null, "Some of the approved files aren't kept any more."]);
  }));

  await check("one item that isn't from Inbound doesn't wait for the Inbound feed", () => alone(async () => {
    const { contributions, recheckContributions } = await import("../lib/data/contributions");
    recheckContributions(); // age() gave the module files a new date: without this the list may be made anew under the test
    const found = contributions(), i = found.inbound.findIndex((x) => x.id === "feed"), original = found.inbound[i];
    let reads = 0;
    found.inbound[i] = { ...original, reader: "provider", module: "counted" };
    found.providers.counted = { readSource: async () => (reads += 1, { rows: [], cached: true }) } as never;
    try {
      put(archiveFile, { "feed:a": { archivedAt: DAY(3), activityAt: null, decision: { label: "Go", title: "Old ask", source: "The feed" } } });
      assert.equal((await loadReviewHistoryItem(`question:${byTask.id}`))!.row.title, "Use the new port?");
      assert.equal(reads, 0);
      assert.equal((await loadReviewHistoryItem("inbound:feed/a"))!.row.title, "Old ask");
      assert.equal(reads, 1);
    } finally {
      found.inbound[i] = original;
      delete found.providers.counted;
    }
  }));

  await check("a row whose title isn't text ends neither the archive's record nor the list", () => alone(async () => {
    feedRows([feedRow("num", { title: 42, ...asks("Approve") }), feedRow("ok", asks("Approve"))]);
    await click("num");
    await click("ok");
    assert.equal((kept("num").decision as { title: string }).title, "42");
    const listed = await inbound();
    assert.deepEqual([listed.titles.sort(), listed.unread], [["42", "Row ok"], []]);
  }));

  await check("a damaged answer record is named, and its repair is seen at once", () => alone(async () => {
    const id = bySession.id, revs = `.dodd/decisions/${id}.revs`, claim = read(`${revs}/1`);
    const listed = async () => {
      const q = await loadReviewHistory({ kind: ["question"], limit: 500 });
      return [q.rows.some((r) => r.id === `question:${id}`), q.unread.map((u) => u.reason)];
    };
    const damaged = [false, [`The question ${id} can't be shown: its answer record is damaged.`]];
    // A newest claim that can't be read: the question was answered, and nothing says how.
    put(`${revs}/1`, "{");
    age();
    assert.deepEqual(await listed(), damaged);
    fs.writeFileSync(at(`${revs}/1`), claim); // in place
    assert.deepEqual(await listed(), [true, []]);
    // A store the reader refuses as a whole, repaired inside the answer records.
    put(`${revs}/99999999999999999999`, "x");
    age();
    assert.deepEqual(await listed(), damaged);
    fs.rmSync(at(`${revs}/99999999999999999999`));
    assert.deepEqual(await listed(), [true, []]);
  }));

  await check("a kept report says all that it said while it waited; keeping, damage, a refused access and a deleted folder are seen at once", () => alone(async () => {
    const opened = (await loadReviewHistoryItem(`feedback:${keptReport}`))!;
    assert.deepEqual([opened.facts, opened.texts], [[{ label: "Kind", value: "Missing", href: null }], [
      { label: "What happened", value: "The filter is missing\nOn the phone.", code: false }, { label: "What was expected", value: "It is there.", code: false }, { label: "Technical details", value: "made-up-details", code: true },
    ]]);
    const listed = async () => { const q = await loadReviewHistory({ kind: ["feedback"] }); return [q.rows.map((r) => r.id).sort(), q.unread.map((u) => u.reason)]; };
    const file = `.dodd/feedback/${keptReport}/report.json`, text = read(file), one = [[`feedback:${keptReport}`], []], none = [[], []];
    age();
    assert.deepEqual([await listed(), await listed()], [one, one]);
    feedback.decideFeedback(stateDir, waits, "keep", feedback.feedbackDigest(feedback.getFeedback(stateDir, waits)!)); // in its own folder: the one above keeps its date
    assert.deepEqual(await listed(), [[`feedback:${keptReport}`, `feedback:${waits}`].sort(), []]);
    fs.rmSync(at(`.dodd/feedback/${waits}`), { recursive: true });
    age();
    assert.deepEqual(await listed(), one);
    fs.writeFileSync(at(file), "{"); // in place
    assert.deepEqual(await listed(), [[], [`The feedback report ${keptReport} can't be shown: it is damaged or from a newer Dodd.`]]);
    fs.writeFileSync(at(file), text);
    age();
    // Refused: the date of the file says nothing about it, before and after.
    const { readFileSync } = fs;
    fs.readFileSync = ((f: fs.PathOrFileDescriptor, ...rest: []) => { if (path.resolve(String(f)) === path.resolve(at(file))) throw Object.assign(new Error("EACCES: made up"), { code: "EACCES" }); return readFileSync(f, ...rest); }) as typeof fs.readFileSync;
    syncBuiltinESMExports();
    fs.utimesSync(at(file), 1, 1);
    try {
      assert.deepEqual(await listed(), [[], [`The feedback report ${keptReport} can't be shown: it can't be read.`]]);
    } finally {
      fs.readFileSync = readFileSync;
      syncBuiltinESMExports();
    }
    assert.deepEqual(await listed(), one, "allowed again");
    fs.rmSync(at(".dodd/feedback"), { recursive: true });
    assert.deepEqual(await listed(), none, "no folder: no report, and nothing is wrong");
  }));

  // ---- what is read again
  await check("a changed task, or a damaged record already seen, doesn't read the applied updates again; a repair is seen", async () => {
    const taskFile = `content/tasks/${fs.readdirSync(at("content/tasks")).find((n) => n.startsWith(`${asking.id}-`))!}`;
    const taskText = read(taskFile), torn = "00000000-0000-4000-8000-000000000000";
    const tornFiles = [".dodd/decisions/Q-torn0001.json", `.dodd/knowledge-updates/${torn}.receipt.json`];
    const original = fs.readdirSync;
    let reads = 0;
    fs.readdirSync = ((dir: string, ...rest: []) => {
      if (path.basename(String(dir)) === "knowledge-updates") reads += 1;
      return original(dir, ...rest);
    }) as typeof fs.readdirSync;
    const load = async () => {
      reads = 0;
      const { rows, unread } = await loadReviewHistory({ limit: 500 });
      return { reads, project: rows.find((r) => r.id === `question:${byTask.id}`)?.project, unread: unread.map((u) => u.reason).sort() };
    };
    try {
      for (const rel of tornFiles) put(rel, "{");
      const damaged = ["1 decided knowledge update can't be read.", "The question Q-torn0001 can't be shown: its file can't be read."];
      age();
      assert.deepEqual([(await load()).reads > 0, await load()], [true, { reads: 0, project: "AA", unread: damaged }], "damaged records are kept as such");

      put(taskFile, taskText.replace("project: AA", "project: BB"));
      assert.deepEqual(await load(), { reads: 0, project: "BB", unread: damaged }, "a changed task reads the rest, not the updates");

      // Repaired in place: the folder keeps its date, the file doesn't.
      fs.writeFileSync(at(tornFiles[1]), JSON.stringify({ status: "intent" }));
      const after = await load();
      assert.deepEqual([after.reads > 0, after.unread], [true, damaged.slice(1)]);
    } finally {
      fs.readdirSync = original;
      for (const rel of tornFiles) fs.rmSync(at(rel), { force: true });
      put(taskFile, taskText);
    }
  });

  // ---- 214 decisions
  const answeredAt = (n: number, when: string) => {
    const id = `Q-bulk${String(n).padStart(4, "0")}`;
    put(`.dodd/decisions/${id}.json`, { id, question: `Bulk question ${n}`, options: ["Yes", "No"], allow_other: false, asked_by: n % 2 ? { kind: "task", ref: asking.id } : { kind: "job", ref: "bulk" }, task_id: n % 2 ? asking.id : undefined, created: DAY(1), answer: { choice: "Yes", at: when } });
  };
  const bulk = 214 - history.rows.length;
  // Seven share each time, so a page of 50 ends between two with the same one.
  for (let n = 0; n < bulk; n += 1) answeredAt(n, `2026-11-10T10:${String(Math.floor(n / 7)).padStart(2, "0")}:00.000Z`);

  await check("214 decisions come in pages of 50, none twice or missing, also when two arrive in between", async () => {
    const whole = await loadReviewHistory({ limit: 500 });
    assert.deepEqual([whole.rows.length, whole.total, whole.all, whole.next], [214, 214, 214, null]);
    const seen: string[] = [];
    let next: string | null = null, pages = 0;
    do {
      const { status, cache, body } = await get(next ? `?before=${next}` : "");
      assert.deepEqual([status, cache], [200, "no-store"]);
      seen.push(...body.rows.map(key));
      next = body.next;
      pages += 1;
      if (pages === 1) {
        assert.equal(body.rows.length, 50);
        answeredAt(900, new Date().toISOString());
        answeredAt(901, new Date().toISOString());
      }
    } while (next);
    assert.equal(pages, 5);
    assert.deepEqual(seen, whole.rows.map(key), "the same rows in the same order; the two new ones are above the first page");
    assert.equal((await loadReviewHistory()).all, 216);
    const ties = whole.rows.filter((r) => r.decidedAt === "2026-11-10T10:03:00.000Z").map((r) => r.id);
    assert.deepEqual([ties.length, ties], [7, [...ties].sort()], "the same time: by id");
  });

  await check("kind, project (none too) and q together; total and all fit; q is taken as text", async () => {
    const whole = (await loadReviewHistory({ limit: 500 })).rows;
    const expect = async (query: ReviewHistoryQuery, keep: (r: ReviewHistoryRow) => boolean) => {
      const got = await loadReviewHistory({ ...query, limit: 500 });
      assert.deepEqual(got.rows.map(key), whole.filter(keep).map(key), JSON.stringify(query));
      assert.deepEqual([got.total, got.all], [got.rows.length, whole.length]);
      return got.total;
    };
    const text = (r: ReviewHistoryRow, q: string) => [r.title, r.detail, r.project, r.target?.label].some((v) => v?.toLowerCase().includes(q));
    assert.ok(await expect({ kind: ["question", "update"], project: ["AA"], q: "PORT" }, (r) => (r.kind === "question" || r.kind === "update") && r.project === "AA" && text(r, "port")) >= 2);
    assert.ok(await expect({ kind: ["question"], project: ["none"], q: "bulk question 1" }, (r) => r.kind === "question" && r.project === null && text(r, "bulk question 1")) > 0);
    assert.ok(await expect({ project: ["BB", "none"] }, (r) => r.project === "BB" || r.project === null) > 0);
    assert.equal(await expect({ q: "the feed" }, (r) => text(r, "the feed")), 1, "a target's label");
    assert.equal(await expect({ q: ".*" }, () => false), 0);
    const routed = (await get("?kind=question,update&project=AA,none&q=bulk&limit=2")).body;
    assert.deepEqual([routed.rows.length, routed.total > 2, routed.all, routed.next !== null], [2, true, whole.length, true]);
  });

  await check("a wrong cursor, limit or kind is 400; the route stops at 100, the loader at 2,000", async () => {
    const cursor = (value: unknown) => Buffer.from(encodeURIComponent(JSON.stringify(value))).toString("base64url");
    for (const query of ["?before=x", `?before=${cursor(["yesterday", "question:a"])}`, `?before=${cursor([null, "nothing"])}`, `?before=${cursor({})}`, "?limit=0", "?limit=101", "?limit=ten", "?limit=-1", "?kind=notice"]) {
      const r = await get(query);
      assert.deepEqual([r.status, typeof r.body.error], [400, "string"], query);
    }
    assert.equal((await get("?limit=100")).body.rows.length, 100);
    assert.equal((await get("?limit=1")).body.rows.length, 1);
    assert.equal((await loadReviewHistory({ limit: 9999 })).rows.length, 216);
    await assert.rejects(loadReviewHistory({ before: "x" }));
  });

  console.log(`review history: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/jobs")).getJobsService().close();
  for (const dir of [workspace, ghDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
