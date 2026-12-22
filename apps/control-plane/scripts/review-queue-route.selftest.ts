// @selftest react-server
// The Review page's one list on a made-up workspace with every kind (lib/data/review-queue.ts):
//   - loading it only reads: it changes no file, and neither new file imports a function that decides or writes;
//   - order, count, project and "asked by"; paused notices, held candidates and owner actions aren't counted;
//   - every action's route exists and accepts exactly that body, and refuses it once the state changed;
//   - each broken store is named in `unread`, without a path, and everything else is still there;
//   - the kinds today's Review page has give the same items here.
// Temp workspace and a stub gh (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/review-queue-route.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-review-queue-"));
const ghDir = fs.mkdtempSync(path.join(tmpdir(), "dodd-review-queue-gh-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_GH_BIN: path.join(ghDir, "fake-gh.mjs"), GH_TOKEN: "tok-selftest" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_ACCOUNTS", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];
fs.writeFileSync(process.env.DODD_GH_BIN!, 'if (process.argv[2] === "issue" && process.argv[3] === "create") console.log("https://github.com/o/r/issues/1");\n');

const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAY = (n: number) => `2026-12-${String(n).padStart(2, "0")}T09:00:00.000Z`;
const SESSION = "11111111-2222-4333-8444-555555555555";
const LOG = "missions/general/sessions/2026-12-02-ports/summary.md";

const at = (rel: string) => path.join(workspace, rel);
const read = (rel: string) => fs.readFileSync(at(rel), "utf8");
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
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
function restore(to: Snapshot) {
  for (const rel of changed(to, snapshot())) {
    const was = to.get(rel);
    if (!was) {
      fs.rmSync(at(rel), { force: true });
      // An emptied folder goes too: a lesson's folder alone counts as a lesson of that name.
      for (let dir = path.dirname(at(rel)); dir !== workspace && !fs.readdirSync(dir).length; dir = path.dirname(dir)) fs.rmdirSync(dir);
      continue;
    }
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), was.bytes);
    fs.utimesSync(at(rel), was.mtime / 1000, was.mtime / 1000);
  }
}

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  // ---- the workspace
  put("dodd.config.yaml", "moduleRoots: [mods]\nmodules:\n  dodd-improve:\n    config:\n      proposalsRepo: o/r\n");
  put("mods/feed/dodd.module.yaml", "name: feed\ncontributes:\n  inbound:\n    - { id: feed, label: The feed, reader: rows-file, renderer: github, cache: feed.json }\n");
  put(".dodd/cache/feed.json", { fetchedAt: new Date().toISOString(), rows: [
    { source: "feed", srcLabel: "The feed", type: "deploy", key: "deploy-1", title: "Approve the deploy", url: "https://example.org/deploy/1", age_iso: DAY(9), decision: { kind: "approval", label: "Approve" } },
    { source: "feed", srcLabel: "The feed", type: "mail", key: "mail-1", title: "Just mail", age_iso: DAY(9) },
  ] });
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  put(`content/${LOG}`, `---\nsession_id: ${SESSION}\nharness: claude-code\nstatus: completed\n---\n\n# The ports session\n`);

  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const asking = store.create({ title: "Which port", project: "AA" }), closed = store.create({ title: "Finished", status: "done", project: "AA" });
  const ask = (text: string, kind: "task" | "job" | "session", ref: string) => tasks.askDecision(stateDir, { question: text, options: ["Yes", "No"], asked_by: { kind, ref } }, { resolveTask: tasks.taskResolver(store) });
  const byTask = ask("Use the new port?", "task", asking.id), byJob = ask("Run it twice?", "job", "nightly"), bySession = ask("Keep the log?", "session", SESSION), byGhost = ask("Who asks?", "session", "someone");
  const answered = ask("Already answered?", "job", "nightly"), withdrawn = ask("Withdrawn?", "job", "nightly");
  tasks.claimAnswer(stateDir, answered.id, { choice: "Yes", expected: "unanswered", requestId: "click-0001" });
  tasks.withdrawDecision(stateDir, withdrawn.id);

  const candidate = (cid: string, title: string, created: string, more: object = {}) => ({ cid, status: "pending", source: { kind: "log", path: LOG, session: "2026-12-02-ports", date: "2026-12-02" }, draft: { title, summary: `${title}, always.`, category: "action", triggers: { prompt: ["port"] } }, why: "", created, ...more });
  put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [
    candidate("c-new", "Check the port first", DAY(1)), candidate("c-known", "Alpha", DAY(3), { draft: { title: "Alpha", summary: "Alpha again.", id: "alpha", category: "action", triggers: { prompt: ["alpha"] } } }),
    candidate("c-held", "Read the log twice", DAY(1), { status: "deferred" }), candidate("c-gone", "Old one", DAY(1), { status: "rejected" }),
  ] });
  const idea = (cid: string, title: string, created: string, more: object = {}) => ({ cid, status: "pending", source: { kind: "report", path: "ops-runs/dodd-improve/2026-12/2026-12-01-dodd-improve.md", date: "2026-12-01" }, draft: { title, summary: `${title}.`, layer: "core", evidence: [] }, mentions: [], created, ...more });
  put(".dodd/proposals/queue.json", { version: 1, seen: {}, backfilled: null, items: [idea("p-1", "Cache the brief", DAY(2)), idea("p-2", "Name the ports", DAY(4)), idea("p-3", "Old idea", DAY(2), { status: "done" })] });

  for (const id of ["alpha", "beta"]) lessonFile(id);
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(workspace, (id) => read(`content/vault/lessons/${id}/README.md`));
  lessonFile("beta", "always: true\n");
  lessonFile("gamma");

  const sources = ["a-new", "a-moved", "b-one", "b-two"].map((label) => ({ id: label, path: `projects/${label[0].repeat(2)}/${label}.md`, owner: label[0].toUpperCase().repeat(2) }));
  put("project-context.yaml", { version: 1, sources, projects: {}, discover: { frontmatter: false } });
  for (const s of sources) put(`content/${s.path}`, "# Notes\nOriginal.\n");
  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: workspace });
  const NEXT = "# Notes\nOriginal.\n- Added.\n", BASE = hash("# Notes\nOriginal.\n");
  const proposed = context.proposeUpdate({ project: "AA", sourceId: "a-new", expectedDigest: BASE, text: NEXT, reason: "Record the port" });
  const moved = context.proposeUpdate({ project: "AA", sourceId: "a-moved", expectedDigest: BASE, text: NEXT, reason: "Record the host" });
  put("content/projects/aa/a-moved.md", "# Notes\nChanged elsewhere.\n");
  const set = context.proposeRelatedUpdate({ project: "BB", reason: "Two notes", files: ["b-one", "b-two"].map((sourceId) => ({ sourceId, expectedDigest: BASE, text: NEXT })) });
  put(`.dodd/knowledge-updates/${set.id}.receipt.json`, { status: "intent", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });

  const activation = await import("@dodd/activation");
  const skill = (name: string, text: string) => put(`.claude/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Use it.\n---\n\n${text}\n`);
  skill("one", "First."); skill("two", "First.");
  activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])) });
  skill("one", "Second."); skill("two", "Second.");
  const two = activation.pendingGroups(workspace).groups.find((g) => g.group === "skill:claude/two")!;
  activation.approveGroup(workspace, { group: two.group, expectedCurrentDigest: two.current!.digest, expectedApprovedDigest: two.approved!.effectiveDigest });
  activation.requestRestore(workspace, { group: two.group, toRevision: 1 });
  activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm test" }] });

  const roadmap = (slug: string, more: object) => put(`content/roadmaps/${slug}/roadmap.json`, { title: slug, ...more });
  roadmap("r-old", { owner_actions: [{ title: "Sign", task: asking.id }, { title: "Finished", task: closed.id }] });
  roadmap("r-new", { project: "Atlas", owner_actions: [{ title: "Sign", task: asking.key, why: "It blocks the port" }] });
  roadmap("r-done", { owner_actions: [{ title: "Left over" }], phases: [{ id: "1", title: "One", items: [{ id: "a", title: "A", status: "done" }] }] });
  roadmap("r-gone", { status: "archived", owner_actions: [{ title: "Archived" }] });
  fs.utimesSync(at("content/roadmaps/r-old/roadmap.json"), 1_700_000_000, 1_700_000_000);

  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { reviewRequest } = await import("../lib/review-queue");
  type Item = Awaited<ReturnType<typeof loadReviewQueue>>["items"][number];
  type Action = Item["actions"][number];
  const { closeContentWatchers } = await import("../lib/content-watch");

  // ---- check 7: reading only
  // The dashboard has the database of the job runs open from its start; the Inbound feed reads a source's job there.
  (await import("../lib/jobs")).getJobsService();
  const cold = snapshot();
  const queue = await loadReviewQueue();
  const warm = snapshot();
  await check("loading the list changes no file (the first time, the lesson reader keeps its parse cache, as on every page)", async () => {
    assert.deepEqual(changed(cold, warm).filter((f) => f !== ".dodd/lessons/index.json"), []);
    const { GET } = await import("../app/api/review/queue/route");
    const response = await GET();
    assert.deepEqual([response.status, response.headers.get("cache-control")], [200, "no-store"]);
    assert.deepEqual(changed(warm, snapshot()), [], "nothing at all from then on");
  });
  await check("the new files import no function that decides or writes", () => {
    const READS: Record<string, string[]> = {
      "@dodd/tasks": ["Decision", "Task", "answerPreconditionOf", "findSessionLogs", "projectResolver", "readDecisions", "taskResolver"],
      "@dodd/lessons": ["LESSONS_DIR", "QueueItem", "PendingReview", "ProposalItem", "currentSetPreview", "heldOrder", "lessonFromCandidate", "lessonNames", "parseFrontmatter", "readQueue", "validateLesson"],
      "@dodd/lessons/session-roots": ["parseSessionPath", "sessionIdsInHead"],
      "@dodd/activation": ["PendingGroup", "currentSetPreview"], "@dodd/project-context": ["ProjectUpdateSummary"],
      "@dodd/roadmaps/types": ["ResolvedRoadmap", "RoadmapSummary"], "@dodd/roadmaps/waiting": ["countsAsWaiting"], "@dodd/core-lib/inbound-contract": ["parseInboundDecisionId"],
      "@/lib/data/inbound": ["buildInboundFeed", "inboundCachedDecisions"], "@/lib/data/proposals": ["getProposalsState"], "@/lib/data/roadmaps": ["loadRoadmap", "loadRoadmaps"], "@/lib/data/tasks": ["taskStore"],
      "@/lib/review-reader": ["readReviewInput"], "@/lib/data/review-queue": ["loadReviewQueue"],
    };
    for (const rel of ["lib/review-queue.ts", "lib/data/review-queue.ts", "app/api/review/queue/route.ts"]) {
      const text = fs.readFileSync(path.join(APP, rel), "utf8");
      let seen = 0;
      for (const [, names, from] of text.matchAll(/^import (?:type )?\{([^}]+)\} from "([^"]+)";$/gm)) {
        seen += 1;
        if (!/^@dodd\/|^@\/lib\/(data\/|review-reader)/.test(from)) continue;
        for (const name of names.split(",").map((n) => n.trim().replace(/^type /, "").replace(/ as .+$/, ""))) assert.ok(READS[from]?.includes(name), `${rel} imports ${name} from ${from}: not on the list of reads`);
      }
      assert.equal(seen, text.match(/^import .*\{/gm)?.length, `${rel}: every named import was looked at`);
      assert.doesNotMatch(text, /\bimport\(|\brequire\(|\bfetch\(/, rel);
      assert.deepEqual([...text.matchAll(/\bfs\.(\w+)/g)].map((m) => m[1]).filter((n) => !["readFileSync", "statSync"].includes(n)), [], `${rel}: files are only read`);
      assert.deepEqual([...text.matchAll(/\bstore\.(\w+)/g)].map((m) => m[1]).filter((n) => !["settings", "list"].includes(n)), [], `${rel}: tasks are only read`);
    }
  });

  // ---- check 2: the list
  const byId = (id: string) => [...queue.items, ...queue.held].find((i) => i.id === id)!;
  await check("every kind is in the list, oldest first and without a date last; only what can be decided is counted", () => {
    assert.deepEqual(queue.unread, []);
    assert.equal(queue.partial, false);
    assert.deepEqual(queue.items.map((i) => i.id).sort(), [
      "activation:check:AA/main", "activation:skill:claude/one", "activation:skill:claude/two|restore", "candidate:c-known", "candidate:c-new", "inbound:feed/deploy-1", "lesson:beta", "lesson:gamma",
      "proposal:p-1", "proposal:p-2", ...[byTask, byJob, bySession, byGhost].map((q) => `question:${q.id}`), `update:AA/${proposed.id}`, `update:AA/${moved.id}`, `update:BB/${set.id}`,
    ].sort());
    const dates = queue.items.map((i) => i.waitingSince), dated = dates.filter((d) => d !== null);
    assert.deepEqual(dates, [...[...dated].sort(), null, null]);
    assert.deepEqual(queue.items.slice(0, 5).map((i) => i.id), ["candidate:c-new", "proposal:p-1", "candidate:c-known", "proposal:p-2", "inbound:feed/deploy-1"]);
    assert.deepEqual(queue.held.map((i) => i.id), ["candidate:c-held"]);
    assert.deepEqual(queue.items.filter((i) => !i.decidable).map((i) => i.id), [`update:AA/${moved.id}`], "the update whose base changed");
    assert.equal(queue.count, queue.items.length - 1);
    assert.deepEqual(queue.notices, []);
  });
  await check("project and asked by: the asking task's, the job, the session's title, or the plain ref", () => {
    const of = (id: string) => [byId(id).project, byId(id).askedBy];
    const session = { kind: "session", ref: SESSION, label: "The ports session", href: `/sessions?session=claude-code%3A${SESSION}` };
    assert.deepEqual(of(`question:${byTask.id}`), ["AA", { kind: "task", ref: asking.id, label: asking.key, href: `/tasks?task=${asking.id}` }]);
    assert.deepEqual(of(`question:${byJob.id}`), [null, { kind: "job", ref: "nightly", label: "nightly", href: "/system?job=nightly" }]);
    assert.deepEqual(of(`question:${bySession.id}`), [null, session]);
    assert.deepEqual(of(`question:${byGhost.id}`), [null, { kind: "session", ref: "someone", label: "someone", href: null }]);
    assert.deepEqual(of("candidate:c-new"), [null, session]);
    assert.deepEqual(of("proposal:p-1"), [null, { kind: "job", ref: "dodd-improve", label: "dodd-improve", href: "/system?job=dodd-improve" }]);
    assert.deepEqual(of(`update:BB/${set.id}`), ["BB", null]);
    assert.deepEqual(of("activation:check:AA/main"), ["AA", null]);
    assert.deepEqual(of("inbound:feed/deploy-1"), [null, { kind: "source", ref: "feed", label: "The feed", href: "/inbound?tab=feed" }]);
  });
  await check("owner actions: a shared one once under the newer roadmap; a closed task's, complete and archived roadmaps' not at all", () => {
    assert.deepEqual(queue.ownerActions, [{ title: "Sign", why: "It blocks the port", project: "AA", roadmap: { slug: "r-new", title: "r-new", href: "/roadmaps/r-new" }, task: { key: asking.key, title: "Which port", href: `/tasks?task=${asking.id}` } }]);
  });

  // ---- check 4: today's page
  await check("today's Review page lists the same items for the kinds it has", async () => {
    const { getReviewIndex } = await import("../lib/data/review");
    const today = (await getReviewIndex()).needs.map((n) => (n.kind === "activation" ? n.key.replace(/:restore$/, "|restore").replace(/:(new|change)$/, "") : n.key.replace(/^(update|inbound):([^:]+):/, "$1:$2/")));
    assert.deepEqual(today.sort(), queue.items.filter((i) => ["update", "lesson", "activation", "inbound"].includes(i.kind)).map((i) => i.id).sort());
  });

  // ---- check 1: every action on its real route
  type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
  const send = async (call: { path: string; body: unknown }) => {
    const parts = call.path.split("/").slice(2), params: Record<string, string> = {};
    let dir = path.join(APP, "app", "api");
    for (const part of parts) {
      const dynamic = fs.existsSync(path.join(dir, part)) ? null : fs.readdirSync(dir).find((d) => /^\[\w+\]$/.test(d));
      if (dynamic) params[dynamic.slice(1, -1)] = part;
      dir = path.join(dir, dynamic ?? part);
    }
    assert.ok(fs.existsSync(path.join(dir, "route.ts")), `${call.path} is a route`);
    const { POST } = await import(`../${path.relative(APP, dir).replaceAll("\\", "/")}/route`) as { POST: Handler };
    const r = await POST(new Request(`http://${HOST}${call.path}`, { method: "POST", headers: BROWSER, body: JSON.stringify(call.body) }), { params: Promise.resolve(params) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const inputs = (i: Item) => ({ reviewed: true, confirm: true, reason: "Not now", note: "#12", text: "Later", target: i.kind === "proposal" ? (i.id === "proposal:p-1" ? "p-2" : "p-1") : "alpha" });
  /** What makes the state an item showed an old one, for every kind whose call is bound to it. */
  const disturb: Record<string, (i: Item) => unknown> = {
    question: (i) => tasks.claimAnswer(stateDir, i.id.slice("question:".length), { choice: "No", expected: "unanswered", requestId: "click-0009" }),
    candidate: (i) => lessons.mergeCandidate(workspace, i.id.slice("candidate:".length), "alpha"),
    lesson: (i) => lessonFile(i.id.slice("lesson:".length), "guard: ask\n"),
    update: () => { for (const s of sources) put(`content/${s.path}`, "# Notes\nAnother edit.\n"); },
    activation: (i) => (i.id.includes("check:") ? activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm test --all" }] })
      : i.id.endsWith("|restore") ? activation.approveGroup(workspace, { group: two.group, ...(skill("two", "Third."), (({ current, approved }) => ({ expectedCurrentDigest: current!.digest, expectedApprovedDigest: approved!.effectiveDigest }))(activation.pendingGroups(workspace).groups.find((g) => g.group === two.group && g.state === "change")!)) })
        : skill("one", "Third.")),
    proposal: (i) => lessons.rejectProposal(workspace, i.id.slice("proposal:".length), ""),
  };
  await check("every action's route accepts exactly its body, and refuses it when the state it showed is gone", async () => {
    const clean = snapshot();
    let calls = 0;
    for (const item of [...queue.items, ...queue.held]) {
      for (const action of item.actions) {
        if ("href" in action.call) { assert.equal(action.call.href, "https://example.org/deploy/1"); continue; }
        const label = `${item.id} ${action.id}`, call = reviewRequest(action as Action, inputs(item));
        if (action.first) { const first = await send(action.first); assert.equal(first.status, 200, `${label}, first: ${JSON.stringify(first.body)}`); }
        const ok = await send(call);
        assert.equal(ok.status, 200, `${label}: ${JSON.stringify(ok.body)}`);
        calls += 1;
        restore(clean);
        // Archiving is bound to the row's activity: newer activity brings the row back, so there is no old state to refuse.
        // Reconciling compares the files again itself; a held candidate is refused by its first call, below.
        if (item.kind === "inbound" || action.id === "reconcile" || action.first?.body.action === "admit") continue;
        disturb[item.kind](item);
        const old = await send(call);
        assert.ok(old.status >= 400 && old.status < 500, `${label} on a changed state: ${old.status} ${JSON.stringify(old.body)}`);
        restore(clean);
      }
    }
    assert.ok(calls > 35, `${calls} calls`);
  });
  await check("a held candidate's Accept admits it first; without that call the route refuses it, and a second admit too", async () => {
    const clean = snapshot(), accept = byId("candidate:c-held").actions.find((a) => a.id === "accept")!;
    const call = reviewRequest(accept);
    assert.equal((await send(call)).status, 400, "not offered yet");
    assert.equal((await send(accept.first!)).status, 200);
    assert.ok((await loadReviewQueue()).items.some((i) => i.id === "candidate:c-held" && i.actions.some((a) => a.id === "reject")), "admitted only: it waits like the others");
    assert.equal((await send(accept.first!)).status, 400);
    assert.deepEqual((({ status, body }) => [status, body.approved])(await send(call)), [200, true]);
    restore(clean);
  });

  // ---- check 3: broken stores
  await check("a paused store is a notice that approves the shown set; its items leave the list and nothing of it is counted", async () => {
    const clean = snapshot();
    fs.rmSync(lessons.activationsFile(workspace));
    fs.writeFileSync(activation.stateFile(workspace), "{");
    const q = await loadReviewQueue();
    assert.deepEqual(q.notices.map((n) => [n.id, n.state.word]), [["lessons-paused", "Not approved yet"], ["activation-paused", "Approval record damaged"]]);
    assert.ok(!q.items.some((i) => i.kind === "lesson" || i.kind === "activation"));
    assert.equal(q.count, queue.count - 5);
    assert.equal(q.partial, false);
    for (const n of q.notices) { const r = await send(reviewRequest(n.actions[0], { confirm: true })); assert.equal(r.status, 200, `${n.id}: ${JSON.stringify(r.body)}`); }
    assert.deepEqual((await loadReviewQueue()).notices, []);
    restore(clean);
  });
  await check("each broken store is named, without a path; the others are still listed", async () => {
    const clean = snapshot();
    const cases: [string, string, () => void][] = [
      ["question", `The question ${byJob.id} can't be shown: its file can't be read.`, () => put(`.dodd/decisions/${byJob.id}.json`, "{")],
      ["question", `The question ${byJob.id} can't be shown: its answer record is damaged.`, () => put(`.dodd/decisions/${byJob.id}.revs/007`, "{")],
      ["candidate", "The lesson candidates can't be read.", () => put(".dodd/lessons/queue.json", "{")],
      ["proposal", "The ideas from sessions can't be read.", () => put(".dodd/proposals/queue.json", { version: 1, items: [{ cid: "x" }] })],
      ["update", "1 knowledge update can't be read.", () => put(`.dodd/knowledge-updates/${proposed.id}.json`, "{")],
      ["update", "The knowledge updates can't be read.", () => put("project-context.yaml", "version: [")],
      ["inbound", "The feed can't be read.", () => put(".dodd/cache/feed.json", "{")],
      ["roadmap", "The roadmap r-new can't be read in full.", () => put("content/roadmaps/r-new/roadmap.json", "{")],
      ["roadmap", "The roadmap r-new can't be read in full.", () => put("content/roadmaps/r-new/roadmap.json", { title: "r-new", streams: [{ file: "lost.json" }] })],
    ];
    for (const [source, reason, breakIt] of cases) {
      breakIt();
      closeContentWatchers(); // the roadmaps are read again at once, whatever the file watcher has seen
      const q = await loadReviewQueue();
      assert.deepEqual(q.unread, [{ source, reason }], reason);
      assert.equal(q.partial, source !== "roadmap", reason);
      const lost = source === "question" ? [`question:${byJob.id}`] : reason.startsWith("1 ") ? [`update:AA/${proposed.id}`] : queue.items.filter((i) => i.kind === source).map((i) => i.id);
      assert.deepEqual(q.items.map((i) => i.id), queue.items.map((i) => i.id).filter((id) => !lost.includes(id)), reason);
      assert.doesNotMatch(JSON.stringify(q.unread), /[A-Za-z]:[\\/]|\/(?:tmp|var|home|Users)\//);
      restore(clean);
      closeContentWatchers();
    }
  });
  await check("an undecided update that can't be shown any more is named: its file was moved, or its project renamed; an applied one isn't", async () => {
    const clean = snapshot(), gone = (id: string) => queue.items.map((i) => i.id).filter((x) => x !== id);
    const moveFile = () => fs.renameSync(at("content/projects/aa/a-new.md"), at("content/projects/aa/a-other.md"));
    const renameProject = () => {
      put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BX, name: Beacon}\n");
      put("project-context.yaml", { version: 1, sources: sources.map((s) => (s.owner === "BB" ? { ...s, owner: "BX" } : s)), projects: {}, discover: { frontmatter: false } });
    };
    for (const [act, id, reason] of [
      [moveFile, `update:AA/${proposed.id}`, "1 undecided knowledge update can't be shown: a file may have been moved, or a record is damaged."],
      [renameProject, `update:BB/${set.id}`, "1 undecided knowledge update can't be shown: the project was renamed or removed."],
    ] as [() => void, string, string][]) {
      act();
      const q = await loadReviewQueue();
      assert.deepEqual([q.unread, q.partial], [[{ source: "update", reason }], true]);
      assert.deepEqual(q.items.map((i) => i.id), gone(id));
      restore(clean);
    }
    context.applyUpdate({ project: "AA", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true });
    put(`.dodd/knowledge-updates/${set.id}.receipt.json`, { status: "applied", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "applied" })) });
    moveFile();
    renameProject();
    const q = await loadReviewQueue();
    assert.deepEqual([q.unread, q.partial], [[], false], "both were applied: nothing waits");
    restore(clean);
  });
  await check("damaged requests for checks and restores are named; without the file nothing was requested", async () => {
    const clean = snapshot(), file = activation.requestsFile(workspace), left = queue.items.map((i) => i.id).filter((id) => id !== "activation:check:AA/main" && !id.endsWith("|restore"));
    fs.writeFileSync(file, "{");
    const q = await loadReviewQueue();
    assert.deepEqual([q.unread, q.partial], [[{ source: "activation", reason: "The checks and restores that wait for approval can't be read." }], true]);
    assert.deepEqual(q.items.map((i) => i.id), left);
    restore(clean);
    fs.renameSync(file, `${file}.away`); // moved, not deleted: it must come back with its own permissions
    const none = await loadReviewQueue();
    assert.deepEqual([none.unread, none.items.map((i) => i.id)], [[], left]);
    fs.renameSync(`${file}.away`, file);
  });
  await check("Accept says what the route then does: approved only when the lessons' approval state is there and whole", async () => {
    const clean = snapshot(), file = lessons.activationsFile(workspace);
    const states: [string, boolean, () => void][] = [
      ["as it is", true, () => {}], ["damaged", false, () => fs.writeFileSync(file, "{")], ["missing", false, () => fs.rmSync(file)],
      ["a fresh workspace, without a lesson", false, () => { fs.rmSync(file); fs.rmSync(at("content/vault/lessons"), { recursive: true }); }],
    ];
    for (const [name, on, set] of states) {
      for (const id of ["candidate:c-new", "candidate:c-held"]) {
        set();
        const q = await loadReviewQueue(), item = [...q.items, ...q.held].find((i) => i.id === id)!, accept = item.actions.find((a) => a.id === "accept")!;
        assert.equal(accept.effect, on ? "Writes the lesson and approves it: agents get it from now on." : "Writes the lesson. Agents get it only once lessons are switched on.", `${id}, ${name}`);
        if (accept.first) assert.equal((await send(accept.first)).status, 200);
        const r = await send(reviewRequest(accept));
        assert.deepEqual([r.status, r.body.approved], [200, on], `${id}, ${name}`);
        restore(clean);
      }
    }
  });
  closeContentWatchers();
  console.log(`review queue route: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/jobs")).getJobsService().close();
  for (const dir of [workspace, ghDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
