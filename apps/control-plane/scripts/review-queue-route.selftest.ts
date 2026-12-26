// @selftest react-server
// The Review page's one list on a made-up workspace with every kind (lib/data/review-queue.ts):
//   - loading it only reads: it decides nothing, and its files import only names on a list of reads. Two readers it shares
//     with other pages write the lessons' parse cache and delete presence records older than 24 hours; nothing else changes;
//   - order, count, project and "asked by"; owner actions are counted, paused notices, held candidates and what can only be closed aren't;
//   - every action's route exists and accepts exactly that body; once the item changed or was decided it answers 409 with
//     that reason, and writes nothing;
//   - each broken store is named in `unread`, without a path, and everything else is still there;
//   - the kinds today's Review page has give the same items here.
// Temp workspace and a stub gh (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/review-queue-route.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
/** Without the feed's log, which has a line for each decision. */
const stores = (files: string[]) => files.filter((f) => !f.startsWith(".dodd/activity/"));
/** The feed's lines written since `was`: "<kind> <item>: <title>". */
const said = (was: Snapshot) => changed(was, snapshot()).filter((f) => f.startsWith(".dodd/activity/")).flatMap((f) => read(f).slice(was.get(f)?.bytes.toString("utf8").length ?? 0).split("\n").filter(Boolean))
  .map((l) => JSON.parse(l) as Record<string, string>).map((l) => `${l.kind} ${l.ref}: ${l.title}`);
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
  const feedback = await import("@dodd/tasks/feedback");
  const report = (n: number, fields: object, by: object = { who: "agent", label: "claude", session: `claude:${SESSION}` }) =>
    feedback.addFeedback(at(".dodd"), feedback.parseNewFeedback({ kind: "looks-wrong", ...fields }), by as never, null, new Date(DAY(n))).id;
  const MARK = "made-up-marker-7f3a", HAPPENED = `The Save button is cut off\r\n  **not bold** a${String.fromCodePoint(0x202e)}b ${MARK}`, DETAILS = `\tTypeError: <b>x</b>\n  at ${MARK}`;
  const cut = report(10, { happened: HAPPENED, expected: `All of it. ${MARK}`, page: `Tasks ${MARK}`, record: "/tasks?task=T-0001", details: DETAILS });
  const plain = report(11, { kind: "idea", happened: "A shorter list" }, { who: "agent", label: null, session: null });
  const mine = report(12, { happened: "My own" }, { who: "me", label: null, session: null }), before = report(12, { happened: "Kept before" });
  feedback.decideFeedback(at(".dodd"), before, "keep", feedback.feedbackDigest(feedback.getFeedback(at(".dodd"), before)!), new Date(DAY(13)));
  put(`content/${LOG}`, `---\nsession_id: ${SESSION}\nharness: claude-code\nstatus: completed\n---\n\n# The ports session\n`);

  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const asking = store.create({ title: "Which port", project: "AA" }), closed = store.create({ title: "Finished", status: "done", project: "AA" });
  const ask = (text: string, kind: "task" | "job" | "session", ref: string) => tasks.askDecision(stateDir, { question: text, options: ["Yes", "No"], asked_by: { kind, ref } }, { resolveTask: tasks.taskResolver(store) });
  const byTask = ask("Use the new port?", "task", asking.id), byJob = ask("Run it twice?", "job", "nightly"), bySession = ask("Keep the log?", "session", SESSION), byGhost = ask("Who asks?", "session", "someone");
  const byRealJob = ask("Take them all in?", "job", "lessons-intake");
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
  const OLD_PRESENCE = ".dodd/presence/session-long-gone.json";
  put(OLD_PRESENCE, { session: "session-long-gone", lastSeen: DAY(1) });
  put(".dodd/presence/session-just-seen.json", { session: "session-just-seen", lastSeen: new Date().toISOString(), lastEvent: "tool" });

  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { loadReviewItem } = await import("../lib/data/review-item");
  const { loadReviewHistoryItem } = await import("../lib/data/review-history");
  const { reviewRequest } = await import("../lib/review-queue");
  const { recheckContributions } = await import("../lib/data/contributions");
  type Item = Awaited<ReturnType<typeof loadReviewQueue>>["items"][number];
  type Action = Item["actions"][number];
  const { closeContentWatchers } = await import("../lib/content-watch");

  // ---- check 7: reading only
  // The dashboard has the database of the job runs open from its start; the Inbound feed reads a source's job there.
  (await import("../lib/jobs")).getJobsService();
  const cold = snapshot();
  const queue = await loadReviewQueue();
  const warm = snapshot();
  await check("loading the list writes the lessons' parse cache and removes the old presence record, as other pages do, and changes nothing else", async () => {
    assert.deepEqual(changed(cold, warm), [".dodd/lessons/index.json", OLD_PRESENCE]);
    assert.ok(cold.has(OLD_PRESENCE) && !warm.has(OLD_PRESENCE));
    const { GET } = await import("../app/api/review/queue/route");
    const response = await GET();
    assert.deepEqual([response.status, response.headers.get("cache-control")], [200, "no-store"]);
    assert.deepEqual(changed(warm, snapshot()), [], "nothing at all from then on");
  });
  await check("its files import only names on this list of reads, in whatever form", () => {
    // Every module the files may use, with the names; "default" only for the two of Node. Anything else is a problem.
    const READS: Record<string, string[]> = {
      "node:crypto": ["randomUUID"], "node:fs": ["default"], "node:path": ["default"], "next/server": ["NextResponse"],
      "@dodd/tasks": ["Decision", "Task", "answerPreconditionOf", "findSessionLogs", "projectResolver", "readDecisions", "shownQuestionDigest", "taskResolver"],
      "@dodd/tasks/round-model": ["Round", "RoundDrafts", "awaitsReply", "countsOf", "draftOf", "isReady", "isRoundOpen", "nextOpen"], "@dodd/tasks/round-owner": ["readDrafts"], "@dodd/tasks/rounds": ["readRounds"],
      "@dodd/tasks/feedback": ["FeedbackReport", "dashboardAddress", "feedbackDigest", "feedbackTitle", "getFeedback", "readFeedback"], "@/lib/feedback-words": ["FEEDBACK_KIND_NAMES", "TECHNICAL"], "@/lib/feedback-view": ["feedbackView"],
      "@dodd/jobs": ["discoverJobDefinitions", "loadWorkspaceConfig"],
      "@dodd/lessons": ["ActivationRecord", "ApprovalEntry", "ID_RE", "LESSONS_DIR", "QueueItem", "PendingReview", "ProposalItem", "Triggers", "broadPrompts", "changesAskedOf", "currentLesson", "currentSetPreview", "entryProblem", "heldOrder", "lessonFromCandidate", "lessonNames", "parseFrontmatter", "readActivationState", "readProposals", "readQueue", "shownDigest", "splitFrontmatter", "validateLesson"],
      "@dodd/lessons/session-roots": ["parseSessionPath", "sessionIdsInHead"],
      "@dodd/activation": ["PendingGroup", "SKILL_ROOTS", "currentSetPreview", "pendingGroups", "requestsFile", "scanViews", "sha256", "stateFile"], "@dodd/project-context": ["ProjectUpdateSummary"],
      "@dodd/roadmaps/types": ["ResolvedRoadmap", "RoadmapSummary"], "@dodd/roadmaps/waiting": ["countsAsWaiting"], "@dodd/core-lib/inbound-contract": ["parseInboundDecisionId"],
      "@/lib/data/inbound": ["buildInboundFeed", "inboundCachedDecisions"], "@/lib/data/project-context": ["openUpdates"], "@/lib/data/proposals": ["getProposalsState"], "@/lib/data/roadmaps": ["isRefused", "loadRoadmap", "loadRoadmaps", "roadmapsNow"], "@/lib/data/tasks": ["taskStore", "workspaceTimeZone"], "@/lib/zone-time": ["dateInZone"],
      "@/lib/data/inbound-archive": ["readArchive"], "@/lib/data/contributions": ["contributions", "SOURCE_GAPS", "sourcesShut"], "@/lib/data/review-item": ["loadReviewItem"], "@/lib/data/review-asked": ["candidateAsked", "commandLines", "ideaAsked"],
      "@/lib/review-reader": ["ReviewSources", "onlyUpdate", "readReviewInput", "readStoredUpdate", "readUpdate"], "@/lib/data/review-queue": ["ReviewStores", "lessonTarget", "loadReviewQueue", "readStores", "sessionOf", "sessionRef"], "@/lib/config": ["CONTENT_ROOT", "ROOT", "STATE_ROOT", "WORKSPACE_ROOT"],
      "@/lib/deadline": ["withDeadline"], "@/lib/logger": ["makeLogger"],"@/lib/staging": ["isStaging"], "@/lib/review-state": ["ReviewRole"], "@/lib/review-index": ["LESSON_WORD", "isOpen"], "@/lib/roadmap-view": ["streamAnchor"],
      "@/lib/activation-view": ["KIND_WORD", "PROBLEM_WORD", "STATE_WORD", "approvalOf", "groupName"], "@/lib/pages/words": ["counted"],
      "@/lib/review-paused": ["PausedKind", "pausedLine", "pausedWords"], "@/lib/unseen": ["visible"], "@/lib/repository-record": ["repositoryRecord"],
      "@/lib/review-queue": ["ADAPTERS", "InboundRecord", "ReviewAction", "ReviewAskedBy", "ReviewEdit", "ReviewEvidence", "ReviewFile", "ReviewItemView", "UpdateRecord", "ReviewKind", "ReviewNotice", "ReviewOwnerAction", "ReviewQueue", "ReviewQueueItem", "ReviewReach", "ReviewRecord", "ReviewSet", "ReviewTarget", "ReviewUnread", "buildReviewQueue", "clean", "isAnswer", "parseReviewId", "reviewItem", "roadmapOwnerActions", "updateWaits"],
    };
    const problems = (text: string): string[] => {
      const found: string[] = [];
      const code = text.replace(/^\s*(?:\/\/|\/?\*).*$/gm, "").replace(/^(?:import|export)\s+(?:type\s+)?([^;"'=(]*?)\s*from\s*"([^"]+)";?/gm, (_, clause: string, from: string) => {
        const braces = /\{([^}]*)\}/.exec(clause)?.[1] ?? "", rest = clause.replace(/\{[^}]*\}/, "").split(",").map((s) => s.trim()).filter(Boolean);
        const names = [...rest.map((n) => (n.startsWith("*") ? "*" : "default")), ...braces.split(",").map((n) => n.trim().replace(/^type /, "").replace(/ as .+$/, "")).filter(Boolean)];
        for (const name of names) if (!READS[from]?.includes(name)) found.push(`${name} of ${from}`);
        return "";
      }).replace(/^import "server-only";$/m, "");
      // What is left must hold no import in another form, no call to the outside, and only reads of files and tasks.
      for (const [m] of code.matchAll(/\bimport\b|\brequire\b|\bfrom\s*["']|\bgetBuiltinModule\b|\bfetch\s*\(/g)) found.push(m);
      for (const [m, name] of code.matchAll(/\bfs\s*(?:\.\s*(\w+)|\[)/g)) if (!["readFileSync", "readdirSync", "statSync", "realpathSync"].includes(name)) found.push(m);
      for (const [m, name] of code.matchAll(/\bstore\s*(?:\.\s*(\w+)|\[)/g)) if (!["settings", "list", "trashed"].includes(name)) found.push(m);
      return found;
    };
    for (const rel of ["lib/feedback-view.ts", "lib/review-paused.ts", "lib/unseen.ts", "lib/repository-record.ts", "lib/review-queue.ts", "lib/data/review-queue.ts", "lib/data/review-item.ts", "lib/data/review-asked.ts", "app/api/review/queue/route.ts", "app/api/review/item/route.ts"]) assert.deepEqual(problems(fs.readFileSync(path.join(APP, rel), "utf8")), [], rel);
    for (const bad of [
      'import * as lessons from "@dodd/lessons";', 'import lessons from "@dodd/lessons";', 'import lessons, { readQueue } from "@dodd/lessons";', 'import {\n  readQueue,\n  rejectCandidate as readAll,\n} from "@dodd/lessons";',
      'export * from "@dodd/lessons";', 'export { acceptCandidate } from "@dodd/lessons";', 'import { triggerJobByName } from "@/lib/jobs";', 'import { getJobsService } from "@/lib/jobs";', 'import { spawnSync } from "node:child_process";',
      'import { writeFileSync } from "node:fs";', 'import "@/lib/jobs";', "import { x } from '@/lib/jobs';", 'const m = await import("@dodd/lessons");', 'const m = require("node:child_process");', 'fs.rmSync("x");', 'store.update("T-1", {});', 'fetch("/api/proposals");',
    ]) assert.notDeepEqual(problems(bad), [], bad);
  });

  // ---- check 2: the list
  const byId = (id: string) => [...queue.items, ...queue.held].find((i) => i.id === id)!;
  await check("every kind is in the list, oldest first and without a date last; counted is what can be decided, and the owner's action", () => {
    assert.deepEqual(queue.unread, []);
    assert.equal(queue.partial, false);
    assert.deepEqual(queue.items.map((i) => i.id).sort(), [
      "activation:check:AA/main", "activation:skill:claude/one", "activation:skill:claude/two|restore", "candidate:c-known", "candidate:c-new", `feedback:${cut}`, `feedback:${plain}`, "inbound:feed/deploy-1", "lesson:beta", "lesson:gamma",
      "proposal:p-1", "proposal:p-2", ...[byTask, byJob, byRealJob, bySession, byGhost].map((q) => `question:${q.id}`), `update:AA/${proposed.id}`, `update:AA/${moved.id}`, `update:BB/${set.id}`,
    ].sort());
    const dates = queue.items.map((i) => i.waitingSince), dated = dates.filter((d) => d !== null);
    assert.deepEqual(dates, [...[...dated].sort(), null, null]);
    assert.deepEqual(queue.items.slice(0, 5).map((i) => i.id), ["candidate:c-new", "proposal:p-1", "candidate:c-known", "proposal:p-2", "inbound:feed/deploy-1"]);
    assert.deepEqual(queue.held.map((i) => i.id), ["candidate:c-held"]);
    assert.deepEqual(byId(`update:AA/${moved.id}`).actions.map((a) => a.id), ["decline", "ask-changes"], "an update whose base changed can still be declined");
    assert.deepEqual(queue.items.filter((i) => i.leftover).map((i) => i.id), [`update:AA/${moved.id}`]);
    assert.deepEqual([queue.count, queue.ownerActions.length], [queue.items.length - 1 + 1, 1]);
    assert.deepEqual(queue.notices, []);
  });
  await check("project and asked by: the asking task's, a job that exists, the session's title, or the plain ref", () => {
    const of = (id: string) => [byId(id).project, byId(id).askedBy];
    const session = { kind: "session", ref: SESSION, label: "The ports session", href: `/sessions?session=claude-code%3A${SESSION}` };
    assert.deepEqual(of(`question:${byTask.id}`), ["AA", { kind: "task", ref: asking.id, label: asking.key, href: `/tasks?task=${asking.id}` }]);
    assert.deepEqual(of(`question:${byRealJob.id}`), [null, { kind: "job", ref: "lessons-intake", label: "lessons-intake", href: "/system?job=lessons-intake" }]);
    assert.deepEqual(of(`question:${byJob.id}`), [null, { kind: "source", ref: "nightly", label: "nightly", href: null }], "there is no job of that name");
    assert.deepEqual(of(`question:${bySession.id}`), [null, session]);
    assert.deepEqual(of(`question:${byGhost.id}`), [null, { kind: "session", ref: "someone", label: "someone", href: null }]);
    assert.deepEqual(of("candidate:c-new"), [null, session]);
    assert.deepEqual(of("proposal:p-1"), [null, { kind: "source", ref: "dodd-improve", label: "dodd-improve", href: null }], "a skill's report, not a job's");
    assert.deepEqual(of(`update:BB/${set.id}`), ["BB", null]);
    assert.deepEqual(of("activation:check:AA/main"), ["AA", null]);
    assert.deepEqual(of(`feedback:${cut}`), [null, { kind: "agent", ref: "claude", label: 'Agent "claude"', href: session.href }], "in quotation marks: it is the agent's own word");
    assert.deepEqual(of(`feedback:${plain}`), [null, { kind: "agent", ref: "agent", label: "An agent", href: null }]);
    assert.deepEqual(of("inbound:feed/deploy-1"), [null, { kind: "source", ref: "feed", label: "The feed", href: "/inbound?tab=feed" }]);
  });
  await check("owner actions: a shared one once under the newer roadmap; a closed task's, complete and archived roadmaps' not at all", () => {
    assert.deepEqual(queue.ownerActions, [{ id: "owner:r-new:0", title: "Sign", why: "It blocks the port", project: "AA", roadmap: { slug: "r-new", title: "r-new", href: "/roadmaps/r-new" }, task: { key: asking.key, title: "Which port", href: `/tasks?task=${asking.id}` } }]);
  });

  // ---- check 1: every action on its real route
  type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
  const send = async (call: { path: string; body: unknown }, headers: Record<string, string> = BROWSER) => {
    const parts = call.path.split("/").slice(2), params: Record<string, string> = {};
    let dir = path.join(APP, "app", "api");
    for (const part of parts) {
      const dynamic = fs.existsSync(path.join(dir, part)) ? null : fs.readdirSync(dir).find((d) => /^\[\w+\]$/.test(d));
      if (dynamic) params[dynamic.slice(1, -1)] = part;
      dir = path.join(dir, dynamic ?? part);
    }
    assert.ok(fs.existsSync(path.join(dir, "route.ts")), `${call.path} is a route`);
    const { POST } = await import(`../${path.relative(APP, dir).replaceAll("\\", "/")}/route`) as { POST: Handler };
    const r = await POST(new Request(`http://${HOST}${call.path}`, { method: "POST", headers, body: JSON.stringify(call.body) }), { params: Promise.resolve(params) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const ref = (i: Item) => i.id.slice(i.id.indexOf(":") + 1);
  const alpha = () => ({ id: "alpha", expected: lessons.shownDigest("lesson-target", read("content/vault/lessons/alpha/README.md")) });
  const otherIdea = (i: Item) => { const id = i.id === "proposal:p-1" ? "p-2" : "p-1"; return { id, expected: lessons.shownDigest("proposal-target", lessons.readProposals(workspace).items.find((x) => x.cid === id)!) }; };
  /** What the owner gives for any action; for one with a preview, the text they read there. */
  const inputs = async (i: Item, a: Action) => ({ reviewed: true, confirm: true, reason: "Not now", note: "#12", text: "Later", target: i.kind === "proposal" ? otherIdea(i) : alpha(), ...(a.preview ? { preview: String((await send(a.preview)).body.expectedText) } : {}) });
  const editItem = (file: string, cid: string, change: (item: { draft: { summary: string } }) => void) => {
    const q = JSON.parse(read(file));
    change(q.items.find((x: { cid: string }) => x.cid === cid));
    put(file, q);
  };
  /** Per kind: another state of the item than the one shown, and a decision that came first. False: it can't happen. */
  const STATES: Record<"changed" | "decided", Record<string, (i: Item, action?: string) => unknown>> = {
    changed: {
      question: (i) => put(`.dodd/decisions/${ref(i)}.json`, { ...JSON.parse(read(`.dodd/decisions/${ref(i)}.json`)), question: "Something else?" }),
      candidate: (i) => editItem(".dodd/lessons/queue.json", ref(i), (x) => { x.draft.summary += " Really."; }),
      lesson: (i) => lessonFile(ref(i), "guard: ask\n"),
      // An update whose file changed can still be declined, and changes can be asked for.
      update: (_, action) => { if (action !== "apply") return false; for (const s of sources) put(`content/${s.path}`, "# Notes\nAnother edit.\n"); },
      // A revision that is returned to never changes.
      activation: (i) => (i.id.endsWith("|restore") ? false : i.id.includes("check:") ? activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm test --all" }] }) : skill("one", "Third.")),
      proposal: (i) => editItem(".dodd/proposals/queue.json", ref(i), (x) => { x.draft.summary += " Really."; }),
      feedback: (i) => { const file = `.dodd/feedback/${ref(i)}/report.json`; put(file, { ...JSON.parse(read(file)), details: "Something else" }); },
    },
    decided: {
      question: (i) => tasks.claimAnswer(stateDir, ref(i), { choice: "No", expected: "unanswered", requestId: "click-0009" }),
      candidate: (i) => { if (i.id === "candidate:c-held") lessons.admitCandidate(workspace, "c-held"); lessons.mergeCandidate(workspace, ref(i), "alpha"); },
      // Approving the same state twice is one approval, so the one that came first approved another state.
      lesson: (i) => {
        lessonFile(ref(i), "guard: ask\n");
        const d = lessons.lessonDigests(workspace, ref(i));
        lessons.approveLesson(workspace, ref(i), { expectedCurrentDigest: d.currentDigest, expectedApprovedDigest: d.approvedDigest });
      },
      // The same decision twice is one, so the other one came first. The file of the moved one changed, so it can't be applied.
      update: (i, action) => {
        if (action === "decline") return i.id.endsWith(moved.id) ? false : context.applyUpdate({ project: "AA", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true });
        for (const p of [proposed, moved]) context.declineUpdate({ project: "AA", proposalId: p.id, expected: p.nextDigest });
      },
      activation: (i) => {
        const group = ref(i).replace("|restore", "");
        if (STATES.changed.activation(i) === false) skill("two", "Third.");
        const { current, approved } = activation.pendingGroups(workspace).groups.find((g) => g.group === group && g.state !== "restore")!;
        activation.approveGroup(workspace, { group, expectedCurrentDigest: current!.digest, expectedApprovedDigest: approved?.effectiveDigest ?? null });
      },
      proposal: (i) => lessons.rejectProposal(workspace, ref(i), ""),
      feedback: (i) => feedback.decideFeedback(stateDir, ref(i), "keep", feedback.feedbackDigest(feedback.getFeedback(stateDir, ref(i))!)),
    },
  };
  await check("every action's route accepts exactly its body; once the item changed or was decided it says which, and writes nothing", async () => {
    const clean = snapshot();
    let calls = 0, refused = 0;
    for (const item of [...queue.items, ...queue.held]) {
      for (const action of item.actions) {
        if ("href" in action.call) { assert.equal(action.call.href, "https://example.org/deploy/1"); continue; }
        const start = snapshot(), label = `${item.id} ${action.id}`, call = reviewRequest(action as Action, await inputs(item, action));
        assert.deepEqual(changed(start, snapshot()), [], `${label}: a preview changes nothing`);
        if (action.first) { const first = await send(action.first); assert.equal(first.status, 200, `${label}, first: ${JSON.stringify(first.body)}`); }
        const ok = await send(call);
        assert.equal(ok.status, 200, `${label}: ${JSON.stringify(ok.body)}`);
        calls += 1;
        restore(clean);
        // Archiving is bound to the row's activity: newer activity brings the row back, so there is no old state to refuse.
        // Reconciling compares the files again itself.
        if (item.kind === "inbound" || action.id === "reconcile") continue;
        for (const reason of ["changed", "decided"] as const) {
          if (STATES[reason][item.kind](item, action.id) === false) continue;
          const before = snapshot();
          for (const c of [action.first, action.preview, call]) {
            if (!c) continue;
            const old = await send(c), why = `${label}, ${reason}: ${old.status} ${JSON.stringify(old.body)}`;
            assert.deepEqual([old.status, old.body.reason], [409, reason], why);
            assert.match(String(old.body.error), /^\S.*\.$/, why);
            assert.doesNotMatch(String(old.body.error), /[A-Za-z]:[\\/]|\.dodd/, why);
            if (reason === "decided") assert.match(String(old.body.at), /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, why);
            else assert.ok(!("at" in old.body), why);
            refused += 1;
          }
          assert.deepEqual(changed(before, snapshot()), [], `${label}, ${reason}: nothing is written`);
          restore(clean);
        }
      }
    }
    assert.ok(calls > 40 && refused > 80, `${calls} calls, ${refused} refused`);
  });
  await check("a knowledge update that was applied: the same click again is done already, another revision is refused as decided", async () => {
    const clean = snapshot(), item = byId(`update:AA/${proposed.id}`), call = reviewRequest(item.actions[0], await inputs(item, item.actions[0]));
    assert.equal((await send(call)).status, 200);
    assert.deepEqual((({ status, body }) => [status, body.alreadyApplied])(await send(call)), [200, true]);
    const other = await send({ ...call, body: { ...call.body, reviewedDigest: "0".repeat(64) } });
    assert.deepEqual([other.status, other.body.reason, typeof other.body.at], [409, "decided", "string"]);
    restore(clean);
  });
  const full = async (id: string) => { const v = await loadReviewItem(id); assert.equal(v.status, "waiting", `${id}: ${JSON.stringify(v)}`); return v as Extract<typeof v, { status: "waiting" }>; };
  const fact = (v: { revision: { label: string; value: string }[] }, label: string) => v.revision.find((f) => f.label === label)?.value;
  await check("Decline: an open update, one whose base changed and one whose file is gone are closed for good, with the reason and who took it", async () => {
    const clean = snapshot(), file = "content/projects/aa/a-new.md";
    for (const [id, gone] of [[proposed.id, false], [moved.id, false], [proposed.id, true]] as [string, boolean][]) {
      const label = `update:AA/${id}`;
      if (gone) fs.rmSync(at(file));
      const item = (await loadReviewQueue()).items.find((i) => i.id === label)!, action = item.actions.find((a) => a.id === "decline")!;
      if (gone) {
        assert.deepEqual([item.state.word, item.decidable, item.actions.length], ["A file isn't available", true, 1]);
        const v = await full(label);
        assert.deepEqual([v.summary, v.files.map((f) => [f.path, f.proposed, f.holds]), fact(v, "Shown as")], ["Record the port", [["projects/aa/a-new.md", "- Added.", "unknown"]], proposed.nextDigest]);
      }
      assert.deepEqual(reviewRequest(action, {}).body, { action: "decline", project: "AA", id, expected: (id === proposed.id ? proposed : moved).nextDigest }, "the reason isn't needed");
      const call = reviewRequest(action, { reason: " Not this port. " }), before = snapshot();
      const refused = await send({ ...call, body: { ...call.body, expected: BASE } });
      assert.deepEqual([refused.status, refused.body.reason], [409, "changed"], "not what was shown");
      const long = await send({ ...call, body: { ...call.body, reason: "x".repeat(801) } });
      assert.deepEqual([long.status, long.body.error], [400, "The reason must be at most 800 characters; this one has 801."], "never cut");
      assert.deepEqual(changed(before, snapshot()), []);
      const done = await send(call), first = done.body.declined as { at: string; reason: string; by: string };
      assert.deepEqual([done.status, done.body.status, first.reason, first.by], [200, "declined", "Not this port.", "me"]);
      assert.deepEqual(stores(changed(before, snapshot())), [`.dodd/knowledge-updates/${id}.receipt.json`], "nothing in the project's knowledge");
      const title = id === proposed.id ? "Record the port" : "Record the host", line = `review.declined ${label}: ${title}`;
      assert.deepEqual(said(before), [line]);
      const again = await send(reviewRequest(action, { reason: "Another." }));
      assert.deepEqual([again.status, again.body.alreadyDeclined, again.body.declined], [200, true, first]);
      assert.deepEqual(said(before), [line], "decided once, said once");
      const kept = (await loadReviewHistoryItem(label))!;
      assert.deepEqual([kept.row.outcome, kept.row.detail, kept.row.decidedBy, kept.row.decidedAt, kept.row.canRestore, kept.summary, kept.texts, kept.files, kept.gone],
        ["declined", "Not this port.", "me", new Date(first.at).toISOString(), false, title, [{ label: "Reason", value: "Not this port.", code: false }], null, null], "in the history, also without its file");
      const q = await loadReviewQueue();
      assert.deepEqual([q.items.some((i) => i.id === label), q.unread, await loadReviewItem(label)], [false, [], { status: "decided", id: label, decidedAt: new Date(first.at).toISOString() }]);
      // It opens from the history, also without its file, and stays closed.
      const opened = (await send({ path: "/api/knowledge-updates", body: { action: "get", project: "AA", proposalId: id } }));
      assert.deepEqual([opened.status, opened.body.status, opened.body.currentDigest === ""], [200, "declined", gone]);
      const apply = await send({ path: "/api/knowledge-updates", body: { action: "apply", project: "AA", proposalId: id, reviewedDigest: call.body.expected, confirmed: true } });
      assert.deepEqual([apply.status, apply.body.reason, apply.body.at], [409, "decided", new Date(first.at).toISOString()]);
      restore(clean);
    }
    // Applying it was interrupted: Decline closes it once Apply can't finish it any more.
    const label = `update:AA/${proposed.id}`, inList = async () => (await loadReviewQueue()).items.find((i) => i.id === label)!, choices = async () => (await inList()).actions.map((a) => a.id);
    for (const [write, word, holds] of [[() => put(file, "# Notes\nAnother edit.\n"), "Interrupted, and the file changed since", "other"], [() => fs.rmSync(at(file)), "A file isn't available", "unknown"], [() => put(file, "x".repeat(1_048_577)), "A file is too large", "unknown"]] as [() => void, string, string][]) {
      put(`.dodd/knowledge-updates/${proposed.id}.receipt.json`, { status: "intent", nextDigest: proposed.nextDigest });
      assert.deepEqual(await choices(), ["apply"], "the file is as it was: Apply finishes it");
      write();
      const v = await full(label), call = reviewRequest(v.item.actions[0], { reason: "No." }), before = snapshot();
      assert.deepEqual([v.item.state.word, v.item.actions.map((a) => a.id), v.files.map((f) => f.holds)], [word, ["decline"], [holds]]);
      const done = await send(call), declined = done.body.declined as { by: string; warning: string };
      assert.deepEqual([done.status, declined.by, declined.warning], [200, "me", "Applying it had begun, so part of it may be written."]);
      assert.deepEqual(stores(changed(before, snapshot())), [`.dodd/knowledge-updates/${proposed.id}.receipt.json`], "the file stays as it is");
      assert.equal((await loadReviewItem(label)).status, "decided");
      restore(clean);
    }
    const interrupted = { path: "/api/knowledge-updates", body: { action: "decline", project: "BB", id: set.id, expected: set.revisionSetDigest } };
    const before = snapshot(), r = await send(interrupted);
    assert.deepEqual([r.status, r.body.reason, /Reconcile/.test(String(r.body.error))], [409, undefined, true]);
    assert.deepEqual(changed(before, snapshot()), []);
    fs.rmSync(at(`.dodd/knowledge-updates/${set.id}.receipt.json`));
    assert.deepEqual((await full(`update:BB/${set.id}`)).item.actions.map((a) => a.id), ["apply", "decline", "ask-changes"]);
    assert.equal((await send(interrupted)).status, 200);
    const listed = context.listAllUpdates().updates.find((u) => u.id === set.id)!;
    assert.deepEqual([listed.status, listed.declined?.reason, listed.declined?.by], ["declined", null, "me"], "the set as a whole");
    restore(clean);
  });
  const stored = (id: string) => { const [kind, cid] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)]; return (kind === "candidate" ? lessons.readQueue(workspace).items : lessons.readProposals(workspace).items).find((i) => i.cid === cid)! as import("@dodd/lessons").QueueItem & import("@dodd/lessons").ProposalItem; };
  const shown = (id: string) => { const call = byId(id).actions.find((a) => a.id === "reject")!.call; return { id, expected: String("body" in call && call.body.expected) }; };
  await check("one Reject keeps its reason and who took it, and only the page's own click is the owner's", async () => {
    const clean = snapshot();
    for (const id of ["candidate:c-new", "proposal:p-1"]) {
      const action = byId(id).actions.find((a) => a.id === "reject")!, call = reviewRequest(action, { reason: " Too narrow. " });
      const reason = () => (id.startsWith("candidate") ? stored(id).decisionNote : stored(id).outcome?.note);
      const long = await send({ ...call, body: { ...call.body, note: "x".repeat(801) } });
      assert.deepEqual([long.status, long.body.error], [400, "The reason must be at most 800 characters; this one has 801."]);
      assert.equal(stored(id).status, "pending");
      assert.equal((await send(call)).status, 200);
      assert.deepEqual([reason(), stored(id).decidedBy], ["Too narrow.", "me"]);
      restore(clean);
      assert.equal((await send(call, { host: HOST, "content-type": "application/json" })).status, 200, "as before");
      assert.deepEqual([reason(), stored(id).decidedBy], ["Too narrow.", undefined], "nobody clicked");
      restore(clean);
    }
    assert.ok(!("note" in reviewRequest(byId("candidate:c-new").actions.find((a) => a.id === "reject")!, {}).body), "a candidate's reason isn't needed");
  });
  await check("Reject several: each one as it was shown, with the reason; a changed and a decided one stay and are named", async () => {
    const clean = snapshot(), path = "/api/review/reject-several", ids = ["candidate:c-new", "candidate:c-known", "proposal:p-1", "proposal:p-2"], items = ids.map(shown);
    assert.ok(ids.every((id) => byId(id).rejectTogether));
    editItem(".dodd/lessons/queue.json", "c-new", (x) => { x.draft.summary += " Really."; });
    lessons.markProposalDone(workspace, "p-1", { note: "Built." });
    const r = await send({ path, body: { items, reason: " Not this month. " } });
    const refused = r.body.refused as { id: string; reason: string; message: string }[];
    assert.deepEqual([r.status, r.body.done, refused.map((x) => [x.id, x.reason])], [200, ["candidate:c-known", "proposal:p-2"], [["candidate:c-new", "changed"], ["proposal:p-1", "decided"]]]);
    assert.ok(refused.every((x) => /^This .*\.$/.test(x.message)));
    assert.deepEqual([stored("candidate:c-new").status, stored("proposal:p-1").status, stored("proposal:p-1").outcome?.note], ["pending", "done", "Built."]);
    const known = stored("candidate:c-known"), idea = stored("proposal:p-2");
    assert.deepEqual([known.status, known.decisionNote, known.decidedBy, idea.status, idea.outcome, idea.decidedBy], ["rejected", "Not this month.", "me", "rejected", { note: "Not this month." }, "me"]);
    assert.deepEqual(said(clean), [`review.rejected candidate:c-known: ${known.draft.title}`, `review.rejected proposal:p-2: ${idea.draft.title}`], "one line for each rejected item");
    for (const id of ["candidate:c-known", "proposal:p-2"]) {
      const { row } = (await loadReviewHistoryItem(id))!;
      assert.deepEqual([row.outcome, row.detail, row.decidedBy], ["rejected", "Not this month.", "me"], id);
    }
    const published = changed(clean, snapshot()).filter((f) => f.startsWith("content/outcomes/"));
    assert.equal(published.length, 1, `${published}: the candidate's rejection has its outcome, as a single one has`);
    assert.ok(!read(published[0]).includes("month"), "without the reason, which is private");
    restore(clean);

    put(".dodd/proposals/queue.json", "{");
    const broken = await send({ path, body: { items: [items[2], items[1]], reason: "No." } });
    assert.deepEqual([broken.status, broken.body.done, (broken.body.refused as typeof refused).map((x) => [x.id, x.reason])], [200, ["candidate:c-known"], [["proposal:p-1", "error"]]], "none stops another");
    assert.doesNotMatch(JSON.stringify(broken.body), /\.dodd|[A-Za-z]:[\\/]/);
    restore(clean);
  });
  await check("Reject several: done means stored with this reason by the owner; one rejected before in another way is refused, the same request twice isn't", async () => {
    const clean = snapshot(), path = "/api/review/reject-several", items = ["candidate:c-new", "proposal:p-1"].map(shown), body = { items, reason: "Not this month." };
    type Refused = { id: string; reason: string; message: string }[];
    for (const [note, decidedBy] of [[undefined, undefined], ["Not this month.", undefined], ["Another reason.", "me"]] as const) {
      lessons.rejectCandidate(workspace, "c-new", { note, decidedBy });
      lessons.rejectProposal(workspace, "p-1", note, { decidedBy });
      const before = snapshot(), r = await send({ path, body }), refused = r.body.refused as Refused;
      assert.deepEqual([r.status, r.body.done, refused.map((x) => [x.id, x.reason])], [200, [], items.map((i) => [i.id, "decided"])], `${note} ${decidedBy}`);
      assert.ok(refused.every((x) => /already decided \(rejected\)\. Nothing was done\.$/.test(x.message)));
      assert.deepEqual(changed(before, snapshot()), []);
      restore(clean);
    }
    assert.deepEqual((await send({ path, body })).body, { done: items.map((i) => i.id), refused: [], outcomeFailed: [] });
    const once = snapshot();
    assert.deepEqual((await send({ path, body })).body, { done: items.map((i) => i.id), refused: [], outcomeFailed: [] }, "the very same request");
    assert.deepEqual(stores(changed(once, snapshot())), []);
    restore(clean);
  });
  await check("Reject several names a rejection whose tracked outcome couldn't be written; the same request writes it later", async () => {
    const clean = snapshot(), call = { path: "/api/review/reject-several", body: { items: ["candidate:c-new", "proposal:p-1"].map(shown), reason: "No." } };
    fs.rmSync(at("content/outcomes"), { recursive: true, force: true });
    put("content/outcomes", "a file where the folder belongs");
    const failed = await send(call);
    assert.deepEqual([failed.body.done, failed.body.outcomeFailed, stored("candidate:c-new").status], [["candidate:c-new", "proposal:p-1"], ["candidate:c-new"], "rejected"]);
    fs.rmSync(at("content/outcomes"));
    const again = await send(call);
    assert.deepEqual([again.body.done, again.body.outcomeFailed, [...snapshot().keys()].filter((f) => /^content\/outcomes\/.*\.md$/.test(f))], [["candidate:c-new", "proposal:p-1"], [], [`content/outcomes/lesson/${stored("candidate:c-new").rejectionOutcome?.id}.md`]]);
    restore(clean);
  });
  await check("Reject several waits once for a list that stays locked: the rest isn't tried, and every one is named with \"Try again\"", async () => {
    const { rejectSeveral } = await import("../lib/review-decisions");
    const clean = snapshot(), items = ["proposal:p-1", "candidate:c-new", "candidate:c-known", "proposal:p-2"].map(shown), waitMs = 300;
    fs.writeFileSync(at(".dodd/lessons/queue.json.lock"), "{}");
    const before = snapshot(), from = Date.now(), r = rejectSeveral({ items, reason: "No." }, { waitMs }), took = Date.now() - from;
    assert.deepEqual([r.done, r.refused.map((x) => [x.id, x.reason])], [["proposal:p-1"], items.slice(1).map((i) => [i.id, "error"])]);
    assert.ok(r.refused.every((x) => /Try again\.$/.test(x.message)));
    assert.ok(took >= waitMs && took < 2 * waitMs, `one wait, not one per item: ${took} ms`);
    assert.deepEqual(stores(changed(before, snapshot())), [".dodd/proposals/queue.json"], "only the one before it");
    restore(clean);
  });
  await check("Reject several takes 1 to 50 candidates and ideas, each once, and a reason within the limit; anything else writes nothing", async () => {
    const one = shown("proposal:p-1"), before = snapshot();
    for (const [body, error] of [
      [{ items: [], reason: "x" }, /1 to 50/], [{ items: Array.from({ length: 51 }, (_, i) => ({ ...one, id: `proposal:${i}` })), reason: "x" }, /1 to 50/], [{ items: [one, one], reason: "x" }, /twice/],
      [{ items: [{ ...one, id: `question:${byTask.id}` }], reason: "x" }, /Only lesson candidates and ideas/], [{ items: [{ ...one, id: `update:AA/${proposed.id}` }], reason: "x" }, /Only lesson candidates and ideas/],
      [{ items: [{ id: one.id }], reason: "x" }, /expected|Invalid/], [{ items: [one] }, /The reason is required/], [{ items: [one], reason: " " }, /The reason is required/], [{ items: [one], reason: "x".repeat(801) }, /at most 800 characters; this one has 801/],
    ] as [object, RegExp][]) {
      const r = await send({ path: "/api/review/reject-several", body });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match(String(r.body.error), error);
    }
    assert.deepEqual(changed(before, snapshot()), []);
  });
  await check("Ask for changes: the item waits as before, the note is on it and where its agent reads it; a second one replaces it, a new version starts without", async () => {
    const clean = snapshot(), cli = (script: string, ...args: string[]) => {
      const r = spawnSync(process.execPath, [path.join(APP, "..", "..", "ops", "scripts", script), ...args, "--ws", workspace], { encoding: "utf8", windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout;
    };
    const agentReads: Record<string, () => string> = {
      candidate: () => cli("lessons.mjs", "queue"), proposal: () => cli("proposals.mjs", "list") + cli("proposals.mjs", "show", "p-1"),
      update: () => JSON.stringify([context.getUpdate({ project: "AA", proposalId: proposed.id }), context.listUpdates({ project: "AA" })]),
    };
    for (const id of ["candidate:c-new", "candidate:c-held", "proposal:p-1", `update:AA/${proposed.id}`]) {
      const of = async () => { const q = await loadReviewQueue(); return { count: q.count, item: [...q.items, ...q.held].find((i) => i.id === id)! }; };
      const before = await of(), ask = before.item.actions.find((a) => a.id === "ask-changes")!, seen = agentReads[before.item.kind];
      const send1 = await send(reviewRequest(ask, { note: "Name the file." })), first = send1.body.changesAsked as { note: string; at: string };
      assert.deepEqual([send1.status, send1.body.id, first.note], [200, id, "Name the file."], JSON.stringify(send1.body));
      assert.ok(changed(clean, snapshot()).every((f) => /^\.dodd\/(lessons|proposals|knowledge-updates)\//.test(f)), "beside the item, nowhere else");
      const now = await of();
      assert.deepEqual([now.count, { ...now.item, changesAsked: null }], [before.count, before.item], "the same item, the same version, still waiting");
      assert.deepEqual([now.item.changesAsked, (await full(id)).item.changesAsked], [first, first]);
      assert.match(seen(), /Name the file\./, `an agent reads it, a held back candidate's too: ${id}`);
      assert.equal((await send(reviewRequest(ask, { note: "Shorter, please." }))).status, 200, "it is still the version that was shown");
      assert.equal((await of()).item.changesAsked?.note, "Shorter, please.");
      assert.ok(!seen().includes("Name the file."), "agents get the last one");
      assert.ok([...snapshot()].some(([f, { bytes }]) => f.startsWith(".dodd/") && bytes.includes("Name the file.") && bytes.includes("Shorter, please.")), "both are kept");
      if (!id.startsWith("update")) {
        editItem(id.startsWith("proposal") ? ".dodd/proposals/queue.json" : ".dodd/lessons/queue.json", ref(before.item), (x) => { x.draft.summary += " In a.md."; });
        const next = (await of()).item, bound = (i: Item) => { const c = i.actions.find((a) => a.id === "ask-changes")!.call; return "body" in c && c.body.expected; };
        assert.deepEqual([next.changesAsked, bound(next) === bound(before.item)], [null, false], "a new version");
      }
      restore(clean);
    }
    for (const [body, error] of [[{ id: `question:${byTask.id}`, note: "x" }, /only\.$/], [{ id: "lesson:alpha", note: "x" }, /only\.$/], [{ id: "proposal:p-1" }, /The note is required/], [{ id: "proposal:p-1", note: "x".repeat(801) }, /at most 800 characters; this one has 801/]] as [object, RegExp][]) {
      const r = await send({ path: "/api/review/ask-for-changes", body: { expected: BASE, ...body } });
      assert.equal(r.status, 400);
      assert.match(String(r.body.error), error);
    }
    const interrupted = await send({ path: "/api/review/ask-for-changes", body: { id: `update:BB/${set.id}`, expected: set.revisionSetDigest, note: "x" } });
    assert.deepEqual([interrupted.status, interrupted.body.reason, /Decide on it in Review\.$/.test(String(interrupted.body.error))], [409, undefined, true]);
    assert.ok(!cli("lessons.mjs", "queue").includes("c-held"), "a held back one without a note isn't offered");
    const long = spawnSync(process.execPath, [path.join(APP, "..", "..", "ops", "scripts", "proposals.mjs"), "reject", "p-1", "--note", "x".repeat(801), "--ws", workspace], { encoding: "utf8", windowsHide: true });
    assert.deepEqual([long.status !== 0, long.stderr.trim().split("\n").length], [true, 1], long.stderr);
    assert.match(long.stderr, /The reason must be at most 800 characters; this one has 801\./);
    assert.deepEqual(changed(clean, snapshot()), []);
  });
  await check("no other caller writes there: no browser, another origin, another site, a host that isn't trusted", async () => {
    process.env.DODD_ALLOW_REMOTE_WRITES = "1"; // it opens the writes that need no click, never these
    const before = snapshot(), bare = { host: HOST, "content-type": "application/json" };
    try {
      const asks = ["candidate:c-new", "proposal:p-1", `update:AA/${proposed.id}`].map((id) => reviewRequest(byId(id).actions.find((a) => a.id === "ask-changes")!, { note: "x" }));
      const decline = reviewRequest(byId(`update:AA/${proposed.id}`).actions.find((a) => a.id === "decline")!);
      for (const call of [{ path: "/api/review/reject-several", body: { items: [shown("proposal:p-1")], reason: "x" } }, decline, ...asks]) {
        for (const headers of [bare, { ...bare, origin: `http://${HOST}` }, { ...bare, "sec-fetch-site": "same-origin" }, { ...BROWSER, origin: "http://localhost:38472" }, { ...BROWSER, "sec-fetch-site": "cross-site" }, { ...BROWSER, host: "dodd.example", origin: "http://dodd.example" }] as Record<string, string>[]) {
          const r = await send(call, headers);
          assert.deepEqual([r.status, r.body.code], [403, "browser-only"], `${call.path} ${JSON.stringify(headers)}`);
        }
      }
    } finally {
      delete process.env.DODD_ALLOW_REMOTE_WRITES;
    }
    assert.deepEqual(changed(before, snapshot()), []);
  });
  await check("a merge applies to the lesson and to the idea as they were shown", async () => {
    const clean = snapshot();
    const merge = async (id: string) => { const i = byId(id), a = i.actions.find((x) => x.id === "merge")!; return { a, call: reviewRequest(a, await inputs(i, a)) }; };
    const known = await merge("candidate:c-known"), idea1 = await merge("proposal:p-1");
    assert.deepEqual(known.a.target, { ...alpha(), title: "Title alpha" });
    assert.equal(known.a.effect, 'Adds the source to the lesson "Title alpha", without a new lesson.');
    lessonFile("alpha", "always: true\n");
    editItem(".dodd/proposals/queue.json", "p-2", (x) => { x.draft.summary = "Another idea."; });
    const before = snapshot();
    for (const { call } of [known, idea1]) assert.deepEqual((({ status, body }) => [status, body.reason])(await send(call)), [409, "changed"]);
    const { expectedInto: _, ...unbound } = known.call.body;
    assert.equal((await send({ ...known.call, body: unbound })).status, 400, "a merge of a shown item names what it goes into as shown");
    assert.deepEqual(changed(before, snapshot()), []);
    restore(clean);
  });
  await check("a refusal says what happened: an interrupted update gives no reason, a question or a lesson id that is gone does, a broken lesson file no path", async () => {
    const clean = snapshot();
    const apply = await send({ path: "/api/knowledge-updates", body: { action: "apply", project: "BB", proposalId: set.id, reviewedDigest: set.revisionSetDigest, confirmed: true } });
    assert.deepEqual([apply.status, apply.body.reason], [409, undefined], "some of its files may be written, so it isn't just changed");
    assert.match(String(apply.body.error), /interrupted/);
    const act = async (id: string, name: string) => { const i = byId(id), a = i.actions.find((x) => x.id === name)!; return reviewRequest(a, await inputs(i, a)); };
    const answer = await act(`question:${byJob.id}`, "answer-1"), accept = await act("candidate:c-new", "accept");
    fs.rmSync(at(`.dodd/decisions/${byJob.id}.json`));
    lessonFile("check-the-port-first");
    for (const [call, status] of [[answer, 404], [accept, 400]] as const) assert.deepEqual((({ status: s, body }) => [s, body.reason])(await send(call)), [status, "changed"]);
    const known = await act("candidate:c-new", "accept");
    for (const edits of [{ id: "alpha" }, { title: "Alpha" }]) {
      const own = await send({ ...known, body: { ...known.body, edits } });
      assert.deepEqual([own.status, own.body.reason], [400, undefined], "the owner's own edit names a lesson that exists: the candidate is as it was shown");
    }
    for (const text of ["No frontmatter here.\n","---\ntitle: [\n---\n\nBody.\n"]) {
      put("content/vault/lessons/alpha/README.md", text);
      const merge = await send(await act("candidate:c-known", "merge"));
      assert.match(String(merge.body.error), /alpha.*frontmatter/);
      assert.ok(!String(merge.body.error).includes(path.basename(workspace)), String(merge.body.error));
    }
    restore(clean);
  });
  await check("a held candidate's Accept admits it first; without that call the route refuses it, and admitting it again is no error", async () => {
    const clean = snapshot(), accept = byId("candidate:c-held").actions.find((a) => a.id === "accept")!;
    const call = reviewRequest(accept);
    assert.equal((await send(call)).status, 400, "not offered yet");
    assert.equal((await send(accept.first!)).status, 200);
    assert.ok((await loadReviewQueue()).items.some((i) => i.id === "candidate:c-held" && i.actions.some((a) => a.id === "reject")), "admitted only: it waits like the others");
    const admitted = read(".dodd/lessons/queue.json");
    assert.equal((await send(accept.first!)).status, 200, "admitted meanwhile, by the intake or an earlier click: Accept can follow");
    assert.equal(read(".dodd/lessons/queue.json"), admitted, "and nothing is written");
    assert.equal((await send({ ...accept.first!, body: { cid: "c-held", action: "admit" } })).status, 400, "without expected as before");
    assert.deepEqual((({ status, body }) => [status, body.approved])(await send(call)), [200, true]);
    assert.deepEqual((({ status, body }) => [status, body.reason])(await send(call)), [409, "decided"], "accepted once: the same click again is told so");
    restore(clean);
  });
  await check("an issue whose text the leak scan complains about is posted only by \"Post anyway\", and only as it was previewed", async () => {
    const clean = snapshot();
    editItem(".dodd/proposals/queue.json", "p-1", (x) => { x.draft.summary = `Ask ${["someone", "corp-mail.net"].join("@")} first.`; });
    const item = (await loadReviewQueue()).items.find((i) => i.id === "proposal:p-1")!;
    const [issue, anyway] = ["issue", "issue-anyway"].map((id) => item.actions.find((a) => a.id === id)!);
    const preview = await send(issue.preview!);
    assert.deepEqual([preview.status, preview.body.findings], [200, 1]);
    const given = { confirm: true, preview: String(preview.body.expectedText) };
    assert.deepEqual((({ status, body }) => [status, body.needsConfirm, body.reason])(await send(reviewRequest(issue, given))), [409, true, undefined], "another refusal: the item is as it was shown");
    const { expectedText: _text, ...unread } = reviewRequest(anyway, given).body;
    assert.equal((await send({ path: "/api/proposals", body: unread })).status, 400, "an issue of a shown idea names the text that was read");
    const old = await send(reviewRequest(anyway, { ...given, preview: "0".repeat(64) }));
    assert.deepEqual([old.status, old.body.reason], [409, "changed"]);
    assert.equal((await send(reviewRequest(anyway, given))).status, 200);
    restore(clean);
  });

  // ---- one item in full
  const itemRoute = async (id: string) => { const { GET } = await import("../app/api/review/item/route"); const r = await GET(new Request(`http://${HOST}/api/review/item?${new URLSearchParams({ id })}`)); return { status: r.status, body: await r.json() as Awaited<ReturnType<typeof loadReviewItem>> }; };
  await check("every item of the list opens in full, the same as in the list, and opening one writes nothing", async () => {
    await loadReviewQueue(); // the parse cache is as it should be
    const before = snapshot(), same = (i: Item) => JSON.stringify(i).replace(/"request_id":"[^"]+"/g, "");
    for (const item of [...queue.items, ...queue.held]) {
      const { status, body } = await itemRoute(item.id);
      assert.equal(status, 200, item.id);
      assert.ok(body.status === "waiting", item.id);
      assert.equal(same(body.item), same(item));
      assert.ok(body.revision.length > 0 && body.revision.every((f) => f.label && f.value), item.id);
      assert.equal(body.mergeTargets.length > 0, item.actions.some((a) => a.id === "merge"), item.id);
      assert.ok(body.mergeTargets.every((t) => t.effect?.includes(`"${t.title}"`)), `${item.id}: each target says what a merge into it does`);
    }
    assert.deepEqual(changed(before, snapshot()), []);
  });
  await check("a candidate shows the whole lesson Accept writes and its triggers, with what can't be seen written out", async () => {
    const clean = snapshot(), RLO = String.fromCodePoint(0x202e), long = "Read every line. ".repeat(900).trim();
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { why: `Because${RLO}.`, draft: { ...x.draft, detail: long, triggers: { prompt: ["port", "the"], tools: ["^Bash$"], input: ["deploy"], cwd: ["D:/work"] }, guard: "deny" } }));
    const v = await full("candidate:c-new");
    assert.deepEqual(v.item.reach, { always: false, guard: "deny", prompts: ["the"] });
    assert.deepEqual(["Every session", "Guard", "Words in a message", "Tools", "Tool input", "Folders"].map((l) => fact(v, l)), ["no", "refuses matching tool calls", "port, the (nearly every message has: the)", "^Bash$", "deploy", "D:/work"]);
    assert.ok(v.summary!.includes(long) && v.summary!.includes("Because[U+202E]."), "nothing is cut or hidden");
    const accept = v.item.actions.find((a) => a.id === "accept")!;
    assert.equal((await send(reviewRequest(accept, { reviewed: true }))).status, 200);
    const written = lessons.splitFrontmatter(read("content/vault/lessons/check-the-port-first/README.md"))!.body.trim();
    assert.ok(v.summary!.endsWith(written.replace(RLO, "[U+202E]")), "it is the text that was written");
    restore(clean);
    assert.equal((await full("candidate:c-new")).summary, "## Lesson\n\nCheck the port first, always.", "the summary once");
  });
  await check("advice with an edited draft names each change; Accept writes the original, and with what each change sends, the advised lesson", async () => {
    const clean = snapshot(), RLO = String.fromCodePoint(0x202e), detail = `${"Look at the port. ".repeat(30).trim()}${RLO}`, file = "content/vault/lessons/check-the-port-first/README.md";
    const advise = (draft: object) => editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { suggestion: { action: "accept", note: "Shorter", at: DAY(2), draft } }));
    const draft = { title: "Check the port", summary: "Check the port, always.", id: "check-port", severity: "high", detail, guard: "ask", triggers: { tools: ["^Bash$"], input: ["port{1,2}"] } };
    advise(draft);
    const listed = (await loadReviewQueue()).items.find((i) => i.id === "candidate:c-new")!, v = await full("candidate:c-new"), edits = v.item.suggested!.edits!;
    assert.deepEqual(edits.map((e) => [e.label, e.value]), [["Title", draft.title], ["Summary", draft.summary], ["Lesson", draft.id], ["Severity", "high"], ["Guard", "ask"], ["Detail", detail.replace(RLO, "[U+202E]")], ["Triggers", "tools: ^Bash$; input: port{1,2}"]], "the category stays, so it isn't named");
    assert.deepEqual(listed.suggested!.edits!.map((e) => e.label), edits.map((e) => e.label));
    assert.ok(listed.suggested!.edits!.every((e) => e.value.length <= 200 && !("send" in e)), "short in the list");
    const accept = v.item.actions.find((a) => a.id === "accept")!, call = reviewRequest(accept);
    assert.match(accept.effect, / It writes the original wording, not the suggested one\.$/);
    assert.equal((await send(call)).status, 200);
    assert.match(read(file), /title: Check the port first\n/);
    restore(clean);
    advise(draft);
    const suggested = v.item.actions.find((a) => a.id === "accept-suggested")!;
    assert.match(suggested.effect, / It takes the suggested wording: Title, Summary, Lesson, Severity, Guard, Detail, Triggers\.$/);
    assert.throws(() => reviewRequest(suggested), /missing: reviewed/, "the guard that it adds is read first");
    assert.equal((await send(reviewRequest(suggested, { reviewed: true }))).status, 200);
    const queued = lessons.readQueue(workspace).items.find((i) => i.cid === "c-new")!, advised = lessons.lessonFromCandidate(queued, draft as object);
    const written = read("content/vault/lessons/check-port/README.md");
    assert.deepEqual([lessons.parseFrontmatter(written), lessons.splitFrontmatter(written)!.body.trim()], [advised.fm, advised.body.trim()]);
    restore(clean);
    advise({ triggers: { prompt: ["port"], cwd: ["D:/work"] } });
    assert.deepEqual((await full("candidate:c-new")).item.suggested!.edits, [{ label: "Triggers", value: "prompt: port; cwd: D:/work", send: null }], "the route has no field for folders");
    advise({ title: "Check the port first" });
    const none = (await full("candidate:c-new")).item;
    assert.deepEqual([none.suggested!.edits, none.actions.some((a) => /original wording/.test(a.effect))], [null, false], "it changes nothing");
    assert.ok(!none.actions.some((a) => a.id === "accept-suggested"), "and there is nothing to choose");
    restore(clean);
  });
  // The advice for c-new, a draft with `more`; `take` accepts with what the named edits send and gives the lesson file.
  const advised = async (more: object, advice: object) => {
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { suggestion: { action: "accept", note: "Better", at: DAY(2), draft: advice }, draft: { ...x.draft, ...more } }));
    const { item } = await full("candidate:c-new"), { edits, reach, needs } = item.suggested!, accept = item.actions.find((a) => a.id === "accept")!;
    const take = async (id: string, ...labels: string[]) => {
      const call = reviewRequest(accept, { reviewed: true }), sends = edits!.filter((e) => labels.includes(e.label)).map((e) => e.send);
      const sent = await send({ ...call, body: { ...call.body, edits: Object.assign({}, ...sends) } });
      assert.equal(sent.status, 200, JSON.stringify(sent));
      return lessons.parseFrontmatter(read(`content/vault/lessons/${id}/README.md`)) as Record<string, unknown>;
    };
    return { edits: edits!, reach, needs, own: accept.needs, take };
  };
  await check("a new title alone keeps the lesson id that is shown; an advised id wins over it", async () => {
    const clean = snapshot(), title = "Look at the port";
    for (const advice of [{ title }, { title, id: "check-the-port-first" }]) {
      const a = await advised({ id: undefined }, advice);
      assert.deepEqual(a.edits.map((e) => e.label), ["Title"]);
      assert.equal((await a.take("check-the-port-first", "Title")).title, title);
      restore(clean);
    }
    const both = await advised({ id: undefined }, { title, id: "look-first" });
    assert.equal((await both.take("look-first", "Title", "Lesson")).title, title);
    restore(clean);
  });
  await check("advice that takes the guard away can't be sent, because the route keeps the draft's guard", async () => {
    const clean = snapshot(), triggers = { tools: ["^Bash$"], input: ["deploy"] };
    const a = await advised({ guard: "deny", triggers }, { guard: "none", severity: "high" });
    assert.deepEqual(a.edits, [{ label: "Severity", value: "high", send: { severity: "high" } }, { label: "Guard", value: "none", send: null }]);
    assert.deepEqual([a.reach, a.needs], [{ always: false, guard: "deny", prompts: [] }, ["reviewed"]], "the guard stays");
    assert.equal((await a.take("check-the-port-first", "Severity", "Guard")).guard, "deny");
    restore(clean);
  });
  await check("advice says how far the lesson reaches with it, and needs a yes that it was read, also when the draft itself doesn't", async () => {
    const clean = snapshot();
    const a = await advised({}, { guard: "deny", triggers: { tools: [".*"], prompt: ["the"] } });
    assert.deepEqual([a.own, a.reach, a.needs], [[], { always: false, guard: "deny", prompts: ["the"] }, ["reviewed"]]);
    restore(clean);
    const less = await advised({ triggers: { prompt: ["the"] } }, { triggers: { prompt: ["port"] } });
    assert.deepEqual([less.own, less.reach, less.needs], [["reviewed"], null, []], "the draft's own needs stay with Accept");
    restore(clean);
    const folders = await advised({ triggers: { prompt: ["the"] } }, { title: "Look at the port", triggers: { prompt: ["port"], cwd: ["D:/work"] } });
    assert.deepEqual([folders.reach, folders.needs], [{ always: false, guard: null, prompts: ["the"] }, ["reviewed"]], "triggers that can't be sent leave the draft's");
    restore(clean);
  });
  await check("every character that can't be seen is written out; joiners stay only where the writing needs them", async () => {
    const clean = snapshot(), u = String.fromCodePoint;
    const shown = async (detail: string) => { editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { draft: { ...x.draft, detail } })); return (await full("candidate:c-new")).summary!.split("\n\n").at(-1); };
    for (const c of [0x34f, 0x115f, 0x3164, 0xffa0, 0x2028, 0x2029, 0x200b, 0x200c, 0x200d, 0xfe0f, 0xe0041, 0xe0100]) assert.equal(await shown(`a${u(c)}b`), `a[U+${c.toString(16).toUpperCase().padStart(4, "0")}]b`);
    const persian = u(0x645, 0x6cc, 0x200c, 0x62e), hindi = u(0x915, 0x94d, 0x200d, 0x937), family = u(0x1f468, 0x1f3fd, 0x200d, 0x1f469), flag = u(0x1f3f3, 0xfe0f, 0x200d, 0x1f308), key = u(0x31, 0xfe0f, 0x20e3);
    for (const text of [persian, hindi, family, flag, key]) assert.equal(await shown(`x ${text} y`), `x ${text} y`);
    assert.equal(await shown(`${persian}${u(0x200c)} ${u(0x645, 0x200d, 0x200d, 0x645)} ${u(0x1f468, 0x200d)}!`), `${persian}[U+200C] ${u(0x645)}[U+200D][U+200D]${u(0x645)} ${u(0x1f468)}[U+200D]!`, "at the end of a word, twice, and after an emoji");
    restore(clean);
  });
  await check("a report is shown whole and as it was written, in no other way than as text, with what can't be seen written out; its address is a link only as a page of the dashboard", async () => {
    const clean = snapshot(), item = await full(`feedback:${cut}`), file = `.dodd/feedback/${cut}/report.json`;
    assert.equal(item.item.title, `The Save button is cut off`);
    assert.equal(item.summary, null, "a summary would be read as Markdown");
    assert.deepEqual(item.texts, [
      { label: "What happened", value: `The Save button is cut off\n  **not bold** a[U+202E]b ${MARK}`, code: false }, { label: "What was expected", value: `All of it. ${MARK}`, code: false },
      { label: "Technical details", value: DETAILS, code: true },
    ]);
    assert.deepEqual(item.facts, [{ label: "Kind", value: "Looks wrong", href: null }, { label: "Page", value: `Tasks ${MARK}`, href: null }, { label: "Address", value: "/tasks?task=T-0001", href: "/tasks?task=T-0001" }]);
    assert.deepEqual([fact(item, "Report"), fact(item, "Written"), fact(item, "Picture"), fact(item, "Shown as")], [cut, "2026-12-10", undefined, feedback.feedbackDigest(feedback.getFeedback(stateDir, cut)!)]);
    const short = await full(`feedback:${plain}`);
    assert.deepEqual([short.texts.map((t) => t.label), short.facts], [["What happened"], [{ label: "Kind", value: "Idea", href: null }]], "what a report doesn't say isn't there");
    for (const record of ["//example.com/a", "javascript:alert(1)", "https://example.com/a", "/tasks/../x"]) {
      put(file, { ...JSON.parse(clean.get(file)!.bytes.toString("utf8")), record });
      assert.deepEqual((await full(`feedback:${cut}`)).facts[2], { label: "Address", value: record, href: null }, record);
    }
    restore(clean);
  });

  await check("a report's text stands in exactly one file, also after Keep; of a rejected one the time is left and that one was rejected; nothing of it is logged", async () => {
    const clean = snapshot(), printed: string[] = [], real = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug }, out = process.stdout.write;
    const note = (...a: unknown[]) => { printed.push(a.map(String).join(" ")); };
    const decide = async (action: string) => {
      Object.assign(console, Object.fromEntries(Object.keys(real).map((k) => [k, note])));
      process.stdout.write = ((s: string) => { printed.push(String(s)); return true; }) as typeof process.stdout.write;
      try {
        const old = await send({ path: `/api/feedback/${cut}`, body: { action, expected: "0".repeat(64) } }), done = await send(reviewRequest(byId(`feedback:${cut}`).actions.find((a) => a.id === action)!, { confirm: true }));
        await loadReviewQueue();
        await loadReviewHistoryItem(`feedback:${cut}`);
        return [old.status, JSON.stringify(old.body).includes(MARK), done.status];
      } finally {
        Object.assign(console, real);
        process.stdout.write = out;
      }
    };
    const holding = (text: string) => [...snapshot()].filter(([, f]) => f.bytes.includes(text)).map(([rel]) => rel);
    const lines = (was: Snapshot) => changed(was, snapshot()).filter((f) => f.startsWith(".dodd/activity/")).flatMap((f) => read(f).slice(was.get(f)?.bytes.toString("utf8").length ?? 0).split("\n").filter(Boolean)).map((l) => JSON.parse(l) as Record<string, string>);
    const report = `.dodd/feedback/${cut}/report.json`;
    assert.deepEqual(holding(MARK), [report]);
    assert.deepEqual(await decide("keep"), [409, false, 200]);
    assert.deepEqual([holding(MARK), JSON.parse(read(report)).details], [[report], DETAILS], "kept, character for character");
    assert.deepEqual(lines(clean).map(({ at: _, ...l }) => l), [{ kind: "feedback.kept", ref: cut, title: "Feedback report kept", actor: "dashboard" }]);
    assert.doesNotMatch(printed.join("\n"), new RegExp(MARK));
    restore(clean);
    printed.length = 0;
    assert.deepEqual(await decide("reject"), [409, false, 200]);
    assert.deepEqual([holding(MARK), holding(cut), fs.existsSync(at(`.dodd/feedback/${cut}`))], [[], [], false]);
    assert.deepEqual(lines(clean).map(({ at: when, ...l }) => [l, /^\d{4}-/.test(when)]), [[{ kind: "feedback.rejected", title: "Feedback report rejected", actor: "dashboard" }, true]]);
    assert.doesNotMatch(printed.join("\n"), new RegExp(`${MARK}|${cut}`));
    restore(clean);
  });

  await check("the merge targets are the ones that exist, each bound to its text: the route takes one as it is given", async () => {
    const clean = snapshot();
    put("content/vault/lessons/broken/README.md", "No frontmatter here.\n");
    const v = await full("candidate:c-new"), idea1 = await full("proposal:p-1");
    assert.deepEqual(v.mergeTargets.map((t) => t.id), ["alpha", "beta", "gamma"]);
    assert.deepEqual(v.mergeTargets[0], { ...alpha(), title: "Title alpha", effect: 'Adds the source to the lesson "Title alpha", without a new lesson.' });
    assert.deepEqual(idea1.mergeTargets.map((t) => [t.id, t.title]), [["p-2", "Name the ports"]], "not itself, and not one that is done");
    for (const [one, target] of [[v, v.mergeTargets[1]], [idea1, idea1.mergeTargets[0]]] as const) assert.equal((await send(reviewRequest(one.item.actions.find((a) => a.id === "merge")!, { target }))).status, 200);
    restore(clean);
  });
  await check("evidence: the sessions with their logs, and any other path as text that nothing opens", async () => {
    const clean = snapshot(), other = "D:\\not there\\ports.md";
    const q = tasks.askDecision(stateDir, { question: "Rests on what?", options: ["Yes", "No"], context: "Two **logs**.", references: ["docs/ports.md", other], sessions: [SESSION, "nobody"], asked_by: { kind: "session", ref: SESSION } });
    const session = { ref: SESSION, label: "The ports session", href: `/sessions?session=claude-code%3A${SESSION}` };
    const v = await full(`question:${q.id}`);
    assert.equal(v.summary, "Two **logs**.");
    assert.deepEqual(v.evidence, { references: [{ path: "docs/ports.md", href: null }, { path: other, href: null }], sessions: [session, { ref: "nobody", label: "nobody", href: null }], said: [] });
    assert.deepEqual((await full("candidate:c-new")).evidence, { references: [], sessions: [session], said: [] });
    editItem(".dodd/proposals/queue.json", "p-1", (x) => Object.assign(x, { mentions: [{ cid: "m", path: LOG, date: null }, { cid: "n", path: LOG, date: null }], draft: { ...x.draft, detail: "The longer case.", evidence: ["It took 4 s."] } }));
    const p = await full("proposal:p-1");
    assert.deepEqual(p.evidence, { references: [{ path: "ops-runs/dodd-improve/2026-12/2026-12-01-dodd-improve.md", href: null }], sessions: [session], said: ["It took 4 s."] });
    assert.equal(p.summary, "Cache the brief.\n\nThe longer case.", "its evidence stands once, in the part of that name");
    assert.equal(fact(p, "Raised"), "3 times");
    assert.deepEqual([fact(p, "Open issue with the same idea"), fact(p, "Similar ideas that wait")], [undefined, undefined]);
    // An issue with the same idea, found by a look that worked, then kept while GitHub can't be asked; and a similar idea that still waits.
    const issue = "https://github.com/acme/orbit/issues/7", hint = (issueLookup: object) => editItem(".dodd/proposals/queue.json", "p-1", (x) => Object.assign(x, { openIssue: issue, issueLookup, possibleDuplicates: ["p-2", "p-gone", "p-1"] }));
    hint({ status: "ok", at: "2026-12-02T10:00:00.000Z" });
    const hinted = await full("proposal:p-1");
    assert.deepEqual([fact(hinted, "Open issue with the same idea"), fact(hinted, "Similar ideas that wait")], [issue, "Name the ports"]);
    hint({ status: "error", at: "2026-12-03T10:00:00.000Z", lastSuccessAt: "2026-12-02T10:00:00.000Z" });
    assert.equal(fact(await full("proposal:p-1"), "Open issue with the same idea"), `${issue} (as of 2026-12-02; the last look at GitHub failed)`);
    // A file of the content folder that is there gets a link, also as a line of an idea's evidence; one outside of it, or gone, stays a text.
    put("content/vault/notes/ports.md", "# Ports\n"); put("elsewhere/secret.md", "# Not for the Library\n");
    fs.symlinkSync(at("elsewhere"), at("content/vault/way-out"), "junction");
    editItem(".dodd/proposals/queue.json", "p-1", (x) => Object.assign(x, { draft: { ...x.draft, evidence: ["content/vault/notes/ports.md#why", "vault/notes/gone.md", "../outside.md", "content/../../outside.md", "vault/way-out/secret.md", "See vault/notes/ports.md for more"] } }));
    const linked = (await full("proposal:p-1")).evidence;
    assert.deepEqual(linked.references.slice(1).map((r) => [r.path, r.href]), [["content/vault/notes/ports.md#why", "/library?item=vault%2Fnotes%2Fports.md"], ["vault/notes/gone.md", null], ["../outside.md", null], ["content/../../outside.md", null], ["vault/way-out/secret.md", null]]);
    assert.deepEqual(linked.said, ["See vault/notes/ports.md for more"]);
    fs.unlinkSync(at("content/vault/way-out"));
    restore(clean);
  });
  await check("a lesson change shows the sources it names: of its file as it is now, or of the approved one where that is gone; and the way to the file", async () => {
    const clean = snapshot(), file = (id: string) => `content/vault/lessons/${id}/README.md`;
    const names = (id: string, sources: unknown[]) => put(file(id), read(file(id)).replace(/^created:/m, `sources: ${JSON.stringify(sources)}\ncreated:`));
    put("content/vault/notes/ports.md", "# Ports\n");
    names("beta", ["vault/notes/ports.md", LOG, "notes/gone.md", "https://example.test/new", "memory: feedback_x.md"]);
    const beta = await full("lesson:beta"), way = (p: string) => `/library?${new URLSearchParams({ item: p })}`;
    assert.deepEqual(beta.evidence.references, [{ path: "vault/notes/ports.md", href: way("vault/notes/ports.md") }, { path: "notes/gone.md", href: null }]);
    assert.deepEqual([beta.evidence.sessions.map((s) => s.ref), beta.evidence.said], [[SESSION], ["https://example.test/new", "memory: feedback_x.md"]]);
    assert.deepEqual(beta.facts, [{ label: "In the Library", value: file("beta"), href: way("vault/lessons/beta/README.md") }]);
    // Approved with its sources, then deleted.
    assert.equal((await send(reviewRequest(beta.item.actions.find((a) => a.id === "approve")!, { reviewed: true, confirm: true }))).status, 200);
    fs.rmSync(at("content/vault/lessons/beta"), { recursive: true });
    const gone = await full("lesson:beta");
    assert.deepEqual([gone.evidence, gone.facts], [beta.evidence, []]);
    restore(clean);
  });
  await check("revision details: what a lesson change changes, the files of a skill, the command of a check, the files of an update", async () => {
    const beta = await full("lesson:beta");
    assert.deepEqual([fact(beta, "Every session"), fact(beta, "Changed")], ["yes (approved: no)", "always"]);
    assert.equal(beta.summary, "Summary for beta.\n\nBody.");
    assert.deepEqual([beta.changes, beta.remark], [[{ label: "Every session", before: "no", after: "yes" }], "Approval covers the lesson's fields. Agents read its text from the file, so a later change of the text alone doesn't wait here. To have it changed first, edit content/vault/lessons/beta/README.md or ask an agent to: the new version then waits here."]);
    const [file, ...rest] = beta.files;
    assert.deepEqual([file?.path, file?.fault, file?.note, rest.length], ["content/vault/lessons/beta/README.md", null, null, 0]);
    assert.equal(file?.proposed, fs.readFileSync(at(file!.path), "utf8"));
    assert.equal(file?.before, file?.proposed?.replace("always: true\n", ""), "the file as it was approved");
    const gamma = await full("lesson:gamma");
    assert.deepEqual([gamma.changes, gamma.files.map((f) => f.before)], [[], [null]], "nothing of a new lesson was approved before");
    const one = await full("activation:skill:claude/one"), checks = await full("activation:check:AA/main"), two = await full("activation:skill:claude/two|restore");
    assert.deepEqual([fact(one, "Approved revision"), fact(one, "Files changed"), fact(checks, "Commands"), fact(two, "Returns to revision")], ["1", "SKILL.md", "verify: pnpm test", "1"]);
    assert.deepEqual([one, checks, two].map((v) => v.remark), ["To have it changed first, edit its files or ask an agent to: the new version then waits here.", "To have it changed first, edit its commands or ask an agent to: the new version then waits here.", "It returns exactly as it was. To have something else, edit its files or ask an agent to: the new version then waits here."]);
    assert.equal(fact(await full(`update:BB/${set.id}`), "Files"), "projects/bb/b-one.md, projects/bb/b-two.md");
  });
  await check("the files of an activation: exactly the texts that its approval sends the digests of, and a text that can't be shown says so", async () => {
    const clean = snapshot(), folder = ".claude/skills/one", id = "activation:skill:claude/one", RLO = String.fromCodePoint(0x202e);
    const files = (v: Awaited<ReturnType<typeof full>>) => v.files.map((f) => [f.path, f.before, f.proposed, f.note, f.fault]);
    const text = (name: string, body: string) => `---\nname: ${name}\ndescription: Use it.\n---\n\n${body}\n`;
    assert.deepEqual(files(await full(id)), [["SKILL.md", text("one", "First."), text("one", "Second."), null, null]]);
    assert.deepEqual(files(await full("activation:skill:claude/two|restore")), [["SKILL.md", text("two", "Second."), text("two", "First."), null, null]], "from what is approved to the revision it returns to");
    assert.deepEqual(files(await full("activation:check:AA/main")), [["Commands", null, "verify: pnpm test\n", null, null]], "a new check has no file before");

    // Every way a file can differ, in one group; then the page approves what it showed, and that is what is delivered.
    put(`${folder}/same.md`, "Same.\n"); put(`${folder}/gone.md`, ""); put(`${folder}/ends.md`, "One.\nTwo.\n");
    const first = await full(id);
    assert.deepEqual(files(first).map(([p, b, a]) => [p, b, a]).slice(1), [["ends.md", null, "One.\nTwo.\n"], ["gone.md", null, ""], ["same.md", null, "Same.\n"]], "a new file has none before; an empty one is empty, not missing");
    assert.equal((await send(reviewRequest(first.item.actions[0]!, { reviewed: true }))).status, 200);
    fs.rmSync(at(`${folder}/gone.md`)); put(`${folder}/ends.md`, "One.\r\nTwo.\r\n"); put(`${folder}/new.md`, `Look${RLO}here.\n`); skill("one", "Third.");
    const shown = await full(id);
    assert.deepEqual(files(shown), [
      ["SKILL.md", text("one", "Second."), text("one", "Third."), null, null], ["ends.md", "One.\nTwo.\n", "One.\nTwo.\n", "Only line endings change.", null],
      ["gone.md", "", null, null, null], ["new.md", null, "Look[U+202E]here.\n", null, null],
    ]);

    // The file changes after the page was read: nothing is approved, the page reads the new text, and only that is approved.
    const approve = shown.item.actions[0]!, before = activation.readActivation(workspace);
    skill("one", "Fourth.");
    const refused = await send(reviewRequest(approve, { reviewed: true }));
    assert.deepEqual([refused.status, refused.body.code, refused.body.reason], [409, "stale", "changed"]);
    assert.deepEqual(activation.readActivation(workspace), before, "nothing was approved");
    const again = await full(id);
    assert.equal(again.files[0]!.proposed, text("one", "Fourth."));
    const call = reviewRequest(again.item.actions[0]!, { reviewed: true });
    assert.equal(call.body.expectedCurrentDigest, activation.pendingGroups(workspace).groups.find((g) => g.group === "skill:claude/one")!.current!.digest);
    assert.equal((await send(call)).status, 200);
    const approved = activation.readActivation(workspace) as { state: { groups: Record<string, { members: { path: string; sha256: string }[] }> } };
    const delivered = Object.fromEntries(approved.state.groups["skill:claude/one"]!.members.map((m) => [m.path, String(activation.readObject(workspace, m.sha256))]));
    assert.deepEqual(delivered, { "SKILL.md": text("one", "Fourth."), "ends.md": "One.\r\nTwo.\r\n", "new.md": `Look${RLO}here.\n`, "same.md": "Same.\n" });

    // What can't be shown is no empty and no unchanged file.
    fs.writeFileSync(at(`${folder}/same.md`), Buffer.from([0xff, 0xfe, 0x41])); put(`${folder}/new.md`, "x".repeat(70_000));
    const broken = await full(id), cannot = "This file can't be shown: it isn't text, or it is too large.";
    assert.deepEqual(files(broken), [["new.md", `Look[U+202E]here.\n`, null, null, cannot], ["same.md", "Same.\n", null, null, cannot]]);
    assert.deepEqual(broken.item.actions, [], "and it can't be approved");
    restore(clean);

    // The approved text is lost, the file is gone: a removal, whose old text can't be shown.
    activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm test\nlint: pnpm lint" }] });
    assert.equal((await full("activation:check:AA/main")).files[0]!.proposed, "verify: pnpm test[U+000A]lint: pnpm lint\n", "a line break in a command is no second command");
    const old = activation.pendingGroups(workspace).groups.find((g) => g.group === "skill:claude/one")!.members![0]!.approvedSha256!;
    fs.rmSync(activation.objectFile(workspace, old));
    const damaged = await full(id);
    assert.deepEqual(files(damaged), [["SKILL.md", null, text("one", "Second."), "The approved version can't be read, so all of it is shown as new.", null]]);
    restore(clean);
    fs.rmSync(at(folder), { recursive: true });
    const goes = await full(id);
    assert.deepEqual(files(goes), [["SKILL.md", text("one", "First."), null, null, null]], "approving a removal shows what goes");
    assert.equal(goes.remark, "To keep it, put its files back or ask an agent to.");
    restore(clean);
  });
  await check("a decided item says so, with the time; an id nobody knows and a store that can't be read are told apart", async () => {
    const clean = snapshot(), view = async (id: string) => { const { status, body } = await itemRoute(id); return [status, body.status, "decidedAt" in body ? body.decidedAt : undefined]; };
    const time = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;
    assert.deepEqual(await view("candidate:c-gone"), [200, "decided", null], "decided, and the store kept no time");
    assert.deepEqual(await view(`feedback:${before}`), [200, "decided", DAY(13)]);
    for (const item of [...queue.items, ...queue.held]) {
      const action = item.actions.find((a) => a.primary && !("href" in a.call)) ?? item.actions.find((a) => !("href" in a.call));
      if (!action || action.id === "reconcile") continue;
      const call = reviewRequest(action as Action, await inputs(item, action));
      if (action.first) await send(action.first);
      assert.equal((await send(call)).status, 200, item.id);
      const [status, word, at] = await view(item.id);
      assert.deepEqual([status, word], [200, "decided"], item.id);
      assert.match(String(at), time, item.id);
      restore(clean);
    }
    for (const id of ["candidate:never", `question:Q-000000`, "lesson:never", "activation:skill:claude/never", "inbound:feed/never", "feedback:x", "feedback:F-000000000000", `feedback:${mine}`, "nonsense", "update:AA/x"]) assert.deepEqual(await view(id), [404, "unknown", undefined], id);
    assert.equal((await itemRoute("")).status, 400);
    const unread = async (id: string) => { const { status, body } = await itemRoute(id); assert.ok(status === 503 && body.status === "unread", `${id}: ${JSON.stringify(body)}`); return body.reason; };
    put(`.dodd/decisions/${byTask.id}.json`, { ...JSON.parse(read(`.dodd/decisions/${byTask.id}.json`)), context: 7 });
    assert.equal(await unread(`question:${byTask.id}`), "Its record is damaged, so it can't be shown.");
    put(".dodd/lessons/queue.json", "{");
    put(`.dodd/decisions/${byJob.id}.json`, "{");
    put(`.dodd/feedback/${cut}/report.json`, "{");
    fs.rmSync(lessons.activationsFile(workspace));
    assert.equal(await unread("candidate:c-new"), "The lesson candidates can't be read.");
    assert.equal(await unread(`question:${byJob.id}`), `The question ${byJob.id} can't be shown: its file can't be read.`);
    assert.match(await unread("lesson:beta"), /^Lessons are paused on this machine\. /);
    assert.deepEqual(await view("question:Q-000000"), [404, "unknown", undefined], "another question's damage says nothing about this one");
    assert.equal((await full("proposal:p-1")).item.id, "proposal:p-1", "and the other stores aren't asked");
    assert.equal(await unread(`feedback:${cut}`), `The feedback report ${cut} can't be shown: it is damaged or from a newer Dodd.`);
    assert.deepEqual([(await full(`feedback:${plain}`)).status, (await view("feedback:F-000000000000"))[1]], ["waiting", "unknown"], "nor does another report's");
    const [torn, other] = ["11111111-2222-4333-8444-555555555555", "11111111-2222-4333-8444-666666666666"];
    put(`.dodd/knowledge-updates/${torn}.json`, "{");
    assert.equal(await unread(`update:AA/${torn}`), "This knowledge update can't be read.");
    assert.deepEqual([(await full(`update:AA/${proposed.id}`)).status, (await view(`update:AA/${other}`))[1], (await view(`update:BB/${proposed.id}`))[1]], ["waiting", "unknown", "unknown"], "nor does another update's; and one is asked for by its own project");
    restore(clean);
  });

  await check("an item that waits again isn't called decided when the store that says so can't be read", async () => {
    const clean = snapshot(), view = async (id: string) => { const v = await loadReviewItem(id); return v.status === "unread" ? v.reason : v.status; };
    const check1 = activation.pendingGroups(workspace).groups.find((g) => g.group === "check:AA/main")!;
    activation.approveGroup(workspace, { group: check1.group, expectedCurrentDigest: check1.current!.digest, expectedApprovedDigest: null });
    assert.equal(await view("activation:check:AA/main"), "decided");
    activation.observeCheck(workspace, { key: "check:AA/main", commands: [{ label: "verify", command: "pnpm lint" }] });
    assert.equal(await view("activation:check:AA/main"), "waiting");
    fs.writeFileSync(activation.requestsFile(workspace), "{");
    assert.equal(await view("activation:check:AA/main"), "The checks and restores that wait for approval can't be read.");
    restore(clean);

    assert.equal(await view("lesson:beta"), "waiting", "it was approved, and changed since");
    const other = path.resolve(at("content/vault/lessons/gamma/README.md")), readFile = fs.readFileSync;
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: []) => { if (path.resolve(String(file)) === other) throw new Error("EACCES"); return readFile(file, ...rest); }) as typeof fs.readFileSync;
    try {
      assert.equal(await view("lesson:beta"), "The lessons and their approvals can't be read.");
    } finally {
      fs.readFileSync = readFile;
    }
    restore(clean);

    put(".dodd/inbound/archive.json", { "feed:deploy-1": { archivedAt: DAY(9), activityAt: DAY(8) } });
    assert.equal(await view("inbound:feed/deploy-1"), "waiting", "it had new activity since");
    put(".dodd/cache/feed.json", "{");
    assert.equal(await view("inbound:feed/deploy-1"), "The feed can't be read.");
    restore(clean);
    assert.equal(await view("candidate:c-gone"), "decided");
  });
  await check("a knowledge update shows its whole reason and each file's text, now and as proposed, or that it changed meanwhile", async () => {
    const clean = snapshot(), u = String.fromCodePoint, reason = `${"Why it is so. ".repeat(40).trim()}${u(0x202e)}!`, file = "content/projects/aa/a-new.md";
    const text = `# Notes\nOriginal.\n- Added${u(0x200b)}.\n`, p = context.proposeUpdate({ project: "AA", sourceId: "a-new", expectedDigest: BASE, text, reason });
    const v = await full(`update:AA/${p.id}`), part = { path: "projects/aa/a-new.md", line: 3, before: "", proposed: "- Added[U+200B].", holds: "before", cut: false, fault: null, note: null };
    assert.equal(v.summary, reason.replace(u(0x202e), "[U+202E]"), "whole");
    assert.deepEqual([v.files, fact(v, "Shown as")], [[part], p.nextDigest]);
    assert.deepEqual((await full(`update:BB/${set.id}`)).files.map((f) => [f.path, f.line, f.before, f.proposed, f.holds]), ["b-one", "b-two"].map((n) => [`projects/bb/${n}.md`, 3, "", "- Added.", "before"]));
    assert.deepEqual((await full(`update:AA/${moved.id}`)).files.map((f) => f.holds), ["other"]);
    assert.deepEqual((await full("candidate:c-new")).files, []);
    for (const blank of ["# Notes\n\nOriginal.\n", "# Notes\nOriginal.", "# Notes\nOriginal.\n\n\n"]) {
      const b = context.proposeUpdate({ project: "AA", sourceId: "a-new", expectedDigest: BASE, text: blank, reason: "Only blank" });
      assert.equal((await full(`update:AA/${b.id}`)).files[0].note, "Only blank lines change, or the line break at the end.", JSON.stringify(blank));
    }
    // The list is read at once and the update after it, so a write right after the call falls between the two.
    const between = async (write: () => void) => { const reading = loadReviewItem(`update:AA/${p.id}`); write(); const seen = await reading; restore(kept); return seen.status === "unread" ? seen.reason : seen.status; };
    const kept = snapshot(), changedNow = "It changed while it was read. Open it again.", record = `.dodd/knowledge-updates/${p.id}.json`, after = "# Notes\nOriginal.\n- Another.\n";
    assert.equal(await between(() => {}), "waiting");
    assert.equal(await between(() => put(record, { ...JSON.parse(read(record)), after, nextDigest: hash(after) })), changedNow);
    assert.equal(await between(() => put(file, "# Notes\nChanged elsewhere.\n")), changedNow);
    restore(clean);

    for (const f of ["b-one", "b-two"]) put(`content/projects/bb/${f}.md`, NEXT);
    put(`.dodd/knowledge-updates/${set.id}.receipt.json`, { status: "applied", appliedAt: DAY(5), revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "applied" })) });
    assert.deepEqual(await loadReviewItem(`update:BB/${set.id}`), { status: "decided", id: `update:BB/${set.id}`, decidedAt: new Date(DAY(5)).toISOString() }, "the receipt has the time of a set");
    restore(clean);
  });
  await check("a lesson says its title and what replaces it, with the approved ones beside; a candidate the title that Accept writes", async () => {
    const clean = snapshot(), lesson = "content/vault/lessons/beta/README.md", title = `The "last" port ${"and again ".repeat(25)}`.trim();
    put(lesson, read(lesson).replace("title: Title beta", "title: Another title").replace("status: active", "status: superseded\nsuperseded_by: alpha"));
    const v = await full("lesson:beta");
    assert.deepEqual([fact(v, "Title"), fact(v, "Replaced by"), fact(v, "Status")], ["Another title (approved: Title beta)", "alpha (approved: none)", "superseded (approved: active)"]);
    restore(clean);
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { draft: { ...x.draft, title } }));
    const c = await full("candidate:c-new");
    assert.equal(fact(c, "Title"), title);
    assert.ok(c.item.title.includes("'last'") && c.item.title.length < title.length, "short in the list");
    restore(clean);
  });
  await check("a retired lesson is no merge target, and its id is still taken; an idea seen once says so", async () => {
    const clean = snapshot(), lesson = "content/vault/lessons/alpha/README.md";
    put(lesson, read(lesson).replace("status: active", "status: retired"));
    const v = await full("candidate:c-known"), merge = v.item.actions.find((a) => a.id === "merge")!;
    assert.deepEqual([v.mergeTargets.map((t) => t.id), merge.target, v.item.state.word, v.item.actions.some((a) => a.id === "accept")], [["beta", "gamma"], undefined, "The lesson exists already", false]);
    assert.equal(fact(await full("proposal:p-1"), "Raised"), "once");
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
    // What is shown is what is approved: the same groups, a check with its commands.
    for (const n of q.notices) assert.deepEqual(n.set.approve.map((a) => a.id).sort(), Object.keys((n.actions[0]!.call as { body: { expected: object } }).body.expected).sort(), n.id);
    for (const n of q.notices) for (const a of n.set.approve) assert.equal(a.commands.length > 0, a.kind === "Check", a.id);
    for (const n of q.notices) { const r = await send(reviewRequest(n.actions[0], { confirm: true })); assert.equal(r.status, 200, `${n.id}: ${JSON.stringify(r.body)}`); }
    assert.deepEqual((await loadReviewQueue()).notices, []);
    restore(clean);
  });
  await check("a folder of skills that can't be opened is named, and no set is offered; one that isn't there is empty", async () => {
    const state = activation.stateFile(workspace), skills = path.join(workspace, ".claude", "skills"), { readdirSync } = fs;
    fs.renameSync(state, `${state}.away`); // moved, not deleted: it must come back with its own permissions
    const offered = async (code?: string) => {
      if (code) fs.readdirSync = ((dir: fs.PathLike, ...rest: []) => { if (path.resolve(String(dir)) === skills) throw Object.assign(new Error(`${code}: made up`), { code }); return readdirSync(dir, ...rest); }) as unknown as typeof fs.readdirSync;
      syncBuiltinESMExports();
      try {
        const q = await loadReviewQueue();
        return [q.notices.map((n) => n.id), q.unread.filter((u) => u.source === "activation").map((u) => u.reason)];
      } finally { fs.readdirSync = readdirSync; syncBuiltinESMExports(); }
    };
    assert.deepEqual(await offered(), [["activation-paused"], []]);
    assert.deepEqual(await offered("EACCES"), [[], ["The set of skills, checks and apps to approve can't be read."]]);
    for (const none of ["ENOENT", "ENOTDIR"]) assert.deepEqual(await offered(none), [["activation-paused"], []], none);
    fs.renameSync(`${state}.away`, state);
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
      ["feedback", `The feedback report ${cut} can't be shown: it is damaged or from a newer Dodd.`, () => put(`.dodd/feedback/${cut}/report.json`, `{"happened": "${MARK}`)],
      ["feedback", `The feedback report ${cut} can't be shown: it was made by a newer Dodd.`, () => put(`.dodd/feedback/${cut}/report.json`, { schema: 2, id: cut })],
      ["feedback", "The feedback reports can't be read.", () => { fs.rmSync(at(".dodd/feedback"), { recursive: true }); put(".dodd/feedback", "in the way"); }],
      ["roadmap", "The roadmap r-new can't be read in full.", () => put("content/roadmaps/r-new/roadmap.json", "{")],
      ["roadmap", "The roadmap r-new can't be read in full.", () => put("content/roadmaps/r-new/roadmap.json", { title: "r-new", streams: [{ file: "lost.json" }] })],
    ];
    for (const [source, reason, breakIt] of cases) {
      breakIt();
      closeContentWatchers(); // the roadmaps are read again at once, whatever the file watcher has seen
      const q = await loadReviewQueue();
      assert.deepEqual(q.unread, [{ source, reason }], reason);
      assert.equal(q.partial, true, reason);
      const lost = source === "question" ? [`question:${byJob.id}`] : reason.includes(cut) ? [`feedback:${cut}`] : reason.startsWith("1 ") ? [`update:AA/${proposed.id}`] : queue.items.filter((i) => i.kind === source).map((i) => i.id);
      assert.deepEqual(q.items.map((i) => i.id), queue.items.map((i) => i.id).filter((id) => !lost.includes(id)), reason);
      assert.doesNotMatch(JSON.stringify(q.unread), /[A-Za-z]:[\\/]|\/(?:tmp|var|home|Users)\//);
      restore(clean);
      closeContentWatchers();
    }
  });
  await check("an undecided update that can't be shown any more is named: its record is damaged, its project renamed, or a file of an interrupted set gone; an applied one isn't", async () => {
    const clean = snapshot(), gone = (id: string) => queue.items.map((i) => i.id).filter((x) => x !== id);
    const moveFile = () => fs.renameSync(at("content/projects/aa/a-new.md"), at("content/projects/aa/a-other.md"));
    // Without its file it can still be declined, unless its record isn't whole either.
    const damage = () => { moveFile(); const record = `.dodd/knowledge-updates/${proposed.id}.json`; put(record, { ...JSON.parse(read(record)), after: "Something else.\n" }); };
    const renameProject = () => {
      put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BX, name: Beacon}\n");
      put("project-context.yaml", { version: 1, sources: sources.map((s) => (s.owner === "BB" ? { ...s, owner: "BX" } : s)), projects: {}, discover: { frontmatter: false } });
    };
    for (const [act, id, reason] of [
      [damage, `update:AA/${proposed.id}`, "1 undecided knowledge update can't be shown: its record is damaged."],
      [renameProject, `update:BB/${set.id}`, "1 interrupted knowledge update can't be shown: the project was renamed or removed. Add the project again, then reconcile the update."],
      [() => { renameProject(); put(`.dodd/knowledge-updates/${set.id}.receipt.json`, "not a receipt"); }, `update:BB/${set.id}`, "1 undecided knowledge update of a renamed or removed project can't be shown: its record is damaged."],
      [() => fs.renameSync(at("content/projects/bb/b-one.md"), at("content/projects/bb/b-other.md")), `update:BB/${set.id}`, "1 interrupted knowledge update can't be shown: a file of it can't be read here now. Bring it back, then reconcile the update."],
    ] as [() => void, string, string][]) {
      act();
      const q = await loadReviewQueue();
      // A project that isn't there any more: no other project's page may count it as its own.
      assert.deepEqual([q.unread, q.partial], [[{ source: "update", reason, ...(reason.includes("removed") ? { elsewhere: true } : {}) }], true]);
      assert.deepEqual(q.items.map((i) => i.id), gone(id));
      restore(clean);
    }
    context.applyUpdate({ project: "AA", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true });
    put(`.dodd/knowledge-updates/${set.id}.receipt.json`, { status: "applied", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "applied" })) });
    moveFile();
    renameProject();
    const q = await loadReviewQueue();
    assert.deepEqual([q.unread, q.partial], [[], false], "both were applied: nothing waits");
    const opened = async (id: string) => (await loadReviewItem(`update:${id}`)).status;
    assert.deepEqual([await opened(`AA/${proposed.id}`), await opened(`BB/${set.id}`), await opened(`AA/${set.id}`)], ["decided", "decided", "unknown"], "also opened by themselves, although a file or the project is gone");
    restore(clean);
    renameProject();
    put(`.dodd/knowledge-updates/${set.id}.receipt.json`, "not a receipt");
    assert.equal(await opened(`BB/${set.id}`), "unread", "a damaged one isn't called decided");
    restore(clean);
    // More decided ones than the list has places, all newer than the one that waits.
    const record = JSON.parse(read(`.dodd/knowledge-updates/${proposed.id}.json`));
    for (let i = 0; i < 501; i++) {
      const id = randomUUID();
      put(`.dodd/knowledge-updates/${id}.json`, { ...record, id });
      put(`.dodd/knowledge-updates/${id}.receipt.json`, { status: "applied", nextDigest: proposed.nextDigest });
    }
    const full = await loadReviewQueue();
    assert.deepEqual([full.items.map((i) => i.id), full.unread, full.partial], [queue.items.map((i) => i.id), [], false], "what was decided takes no place in the list");
    restore(clean);
    // An interrupted set beyond the limits of a search: Reconcile can't reach its files. The engine's own test makes such a workspace.
    const { readReviewInput } = await import("../lib/review-reader");
    const said = (beyond: string[], alone?: boolean) => readReviewInput(workspace, { listAllUpdates: () => ({ updates: [], total: 0, truncated: false, undecided: { unavailable: 0, unregistered: 0, beyond } }) }, alone).unread.filter((u) => u.source === "update").map((u) => u.reason);
    const why = (them: string) => `the workspace has more files than one search looks through, and a file of ${them} lies beyond them. List the files of ${them} in project-context.yaml, then`;
    assert.deepEqual([said(["u-1"]), said(["u-1"], true)], ["1", "This"].map((n) => [`${n} interrupted knowledge update can't be shown (u-1): ${why("it")} it can be reconciled here.`]));
    assert.deepEqual(said(["u-1", "u-2", "u-3", "u-4"]), [`4 interrupted knowledge updates can't be shown (u-1, u-2, u-3 and more): ${why("each")} they can be reconciled here.`]);
  });
  await check("an update whose project is gone can be declined, and no page calls it unread; nothing else is offered or taken", async () => {
    const clean = snapshot(), label = `update:AA/${proposed.id}`;
    put("content/tasks/settings.yaml", "projects:\n  - {key: AX, name: Atlas}\n  - {key: BB, name: Beacon}\n");
    put("project-context.yaml", { version: 1, sources: sources.map((s) => (s.owner === "AA" ? { ...s, owner: "AX" } : s)), projects: {}, discover: { frontmatter: false } });
    const q = await loadReviewQueue(), v = await full(label), before = snapshot();
    assert.deepEqual([q.unread, q.items.find((i) => i.id === label)?.leftover, v.item.state.word, v.item.actions.map((a) => a.id), v.files.map((f) => f.holds)], [[], true, "Its project is gone", ["decline"], ["unknown"]]);
    assert.match(v.item.title, /^Can't be applied any more: /);
    for (const body of [{ action: "get", project: "AA", proposalId: proposed.id }, { action: "apply", project: "AA", proposalId: proposed.id, reviewedDigest: proposed.nextDigest, confirmed: true }, { action: "decline", project: "AX", id: proposed.id, expected: proposed.nextDigest }]) {
      assert.ok((await send({ path: "/api/knowledge-updates", body })).status >= 400, JSON.stringify(body));
    }
    assert.deepEqual(changed(before, snapshot()), []);
    const done = await send(reviewRequest(v.item.actions[0], { reason: "Its project is over." }));
    assert.deepEqual([done.status, stores(changed(before, snapshot()))], [200, [`.dodd/knowledge-updates/${proposed.id}.receipt.json`]]);
    assert.equal((await loadReviewQueue()).items.some((i) => i.id === label), false);
    const kept = (await loadReviewHistoryItem(label))!;
    assert.deepEqual([kept.row.outcome, kept.row.detail, kept.row.project], ["declined", "Its project is over.", "AA"], "it is in the history");
    restore(clean);
  });
  await check("a set of which some files were written: Review proposes the old texts back, for the files as they were shown; a shared file names the others", async () => {
    const clean = snapshot(), label = `update:BB/${set.id}`;
    assert.deepEqual((await full(label)).item.actions.map((a) => a.id), ["reconcile"], "none was written");
    put("content/projects/bb/b-one.md", NEXT);
    put("project-context.yaml", { version: 1, sources: sources.map((s) => (s.owner === "BB" ? { ...s, sharedWith: ["AA"] } : s)), projects: {}, discover: { frontmatter: false } });
    const v = await full(label), action = v.item.actions.find((a) => a.id === "propose-restore")!, call = reviewRequest(action, { reason: "Half of it." }), before = snapshot();
    assert.deepEqual([v.item.actions.map((a) => a.id), v.facts], [["reconcile", "propose-restore"], [{ label: "Shared with", value: "AA", href: null }, ...["b-one", "b-two"].map((n) => ({ label: "In the Library", value: `projects/bb/${n}.md`, href: `/library?item=projects%2Fbb%2F${n}.md` }))]]);
    const again = await send(reviewRequest(v.item.actions[0]));
    assert.deepEqual([again.status, again.body.status], [200, "needs_decision"]);
    restore(before);
    put("content/projects/bb/b-two.md", "# Notes\nChanged elsewhere.\n");
    const old = await send(call);
    assert.deepEqual([old.status, old.body.reason], [409, "changed"], "not the files that were shown: the page reads them again");
    restore(before);
    const made = await send(call), id = `update:BB/${made.body.id}`;
    assert.equal(made.status, 200);
    assert.ok(stores(changed(before, snapshot())).every((f) => f.startsWith(".dodd/")), "no file of the project is written");
    const back = await full(id), apply = back.item.actions.find((a) => a.id === "apply")!;
    assert.match(apply.effect, /^Writes the file as shown\. This also changes the knowledge of AA, which shares it\.$/);
    assert.equal((await full(label)).item.state.word, "Interrupted while it was written", "the set still waits");
    assert.equal((await send(reviewRequest(apply, { reviewed: true }))).status, 200);
    const left = await full(label);
    assert.deepEqual(left.item.actions.map((a) => a.id), ["reconcile"]);
    assert.equal((await send(reviewRequest(left.item.actions[0]))).body.status, "returned_to_review");
    assert.equal((await full(label)).item.actions[0].id, "apply", "and can be applied again");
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
        assert.equal(accept.effect, on ? "Writes the lesson and approves it: agents get it from now on." : "Writes the lesson. Agents get it only once you approve it in Review.", `${id}, ${name}`);
        if (accept.first) assert.equal((await send(accept.first)).status, 200);
        const r = await send(reviewRequest(accept));
        assert.deepEqual([r.status, r.body.approved], [200, on], `${id}, ${name}`);
        restore(clean);
      }
    }
  });
  await check("an option that isn't text is left out and the question is named; no path stands in asked by, whatever its separators", async () => {
    const clean = snapshot(), file = `.dodd/decisions/${byGhost.id}.json`;
    put(file, { ...JSON.parse(read(file)), options: ["Yes", 7, "No"], asked_by: { kind: "session", ref: "D:\\logs\\run-7" } });
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { source: { kind: "log", path: "D:\\notes\\deep\\port.md" } }));
    editItem(".dodd/proposals/queue.json", "p-1", (x) => Object.assign(x, { source: { kind: "report", path: "ops-runs\\lessons-intake\\2026-12\\2026-12-01.md" } }));
    editItem(".dodd/proposals/queue.json", "p-2", (x) => Object.assign(x, { source: { kind: "log", path: LOG.replaceAll("/", "\\") } }));
    const q = await loadReviewQueue(), of = (id: string) => q.items.find((i) => i.id === id)!;
    assert.deepEqual(q.unread, [{ source: "question", reason: `The question ${byGhost.id} has an answer that isn't valid text; that answer isn't offered.` }]);
    const asked = of(`question:${byGhost.id}`);
    assert.deepEqual([asked.actions.map((a) => a.id), asked.askedBy], [["answer-1", "answer-3", "answer-other", "withdraw"], { kind: "session", ref: "run-7", label: "run-7", href: null }]);
    assert.equal((await send(reviewRequest(asked.actions[1]))).status, 200, "the others still work");
    assert.deepEqual(["candidate:c-new", "proposal:p-1", "proposal:p-2"].map((id) => of(id).askedBy?.label), ["port.md", "lessons-intake", "The ports session"]);
    assert.doesNotMatch(JSON.stringify(q.items.map((i) => i.askedBy)), /\\\\|D:/);
    restore(clean);
  });
  await check("a question whose task is in the trash, damaged or gone says where its answer is kept, and that is what happens", async () => {
    const clean = snapshot(), label = `question:${byTask.id}`, name = fs.readdirSync(at("content/tasks")).find((f) => f.startsWith(`${asking.id}-`))!, file = `content/tasks/${name}`, text = read(file);
    const item = async () => (await loadReviewQueue()).items.find((i) => i.id === label)!, kept = () => fs.existsSync(at(`content/tasks/comments/${asking.id}.answers/${byTask.id}.r1.json`));
    const without = (words: string) => async () => {
      const { note, actions } = await item();
      for (const said of [note, actions[0]!.effect]) assert.ok(said.endsWith(`The answer ${words}.`), said);
      assert.equal((await send(reviewRequest(actions[0]!))).status, 200);
    };
    const opened = await full(label);
    assert.deepEqual(opened.facts, [{ label: "Task", value: "Which port", href: `/tasks?task=${asking.id}` }], "the task is named by its title, too");
    store.trash(asking.id);
    await without("is kept for the task that asked, which is in the trash")();
    assert.ok(kept(), "it lies beside the task, for when it is back");
    restore(clean);
    put(file, "---\nid: [\n");
    await without("is kept for the task that asked, which can't be read now")();
    assert.ok(kept());
    restore(clean);
    fs.rmSync(at(file));
    await without("is kept in History, but the task that asked can't be found here")();
    restore(clean);
    // From before questions were bound to their task: with its file damaged nothing can be saved, neither an answer nor a dismissal.
    const { task_id: _bound, ...older } = JSON.parse(read(`.dodd/decisions/${byTask.id}.json`)) as Record<string, unknown>;
    put(`.dodd/decisions/${byTask.id}.json`, older);
    put(file, text.replace("id:", "id: ["));
    const { actions } = await item();
    for (const { effect } of actions) assert.match(effect, /can't be saved until every task file can be read\.$/);
    for (const action of [actions[0]!, actions.at(-1)!]) assert.equal((await send(reviewRequest(action))).status, 400);
    restore(clean);
  });
  await check("the advice stored with a candidate wins over the lesson of the same id, and a trigger that fits every message is shown", async () => {
    const clean = snapshot(), suggestion = { action: "merge", target: "beta", note: "Same rule", at: DAY(2) };
    editItem(".dodd/lessons/queue.json", "c-known", (x) => Object.assign(x, { suggestion }));
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { suggestion: { ...suggestion, target: "never-was" }, draft: { ...x.draft, triggers: { prompt: ["port", "the"] } } }));
    editItem(".dodd/proposals/queue.json", "p-1", (x) => Object.assign(x, { suggestion: { ...suggestion, target: "p-2" } }));
    const q = await loadReviewQueue(), of = (id: string) => q.items.find((i) => i.id === id)!;
    assert.deepEqual(of("candidate:c-known").suggested, { action: "merge", target: { id: "beta", title: "Title beta" }, note: "Same rule", edits: null, reach: null, needs: [] });
    assert.equal(of("candidate:c-known").actions.find((a) => a.id === "merge")!.target!.id, "beta");
    assert.deepEqual([of("candidate:c-new").suggested?.target, of("candidate:c-new").reach], [null, { always: false, guard: null, prompts: ["the"] }]);
    assert.deepEqual(of("proposal:p-1").suggested?.target, { id: "p-2", title: "Name the ports" });
    restore(clean);
  });
  await check("a job that isn't found is said to be missing only when every job definition could be read", async () => {
    const clean = snapshot(), effect = async (id: string) => (await loadReviewQueue()).items.find((i) => i.id === `question:${id}`)!.effect;
    // The dashboard keeps its list of modules for two seconds. It is asked anew after each change here: otherwise it
    // depends on the clock whether the next check still sees the damaged file.
    const { recheckContributions } = await import("../lib/data/contributions");
    assert.match(await effect(byJob.id), /no job of that name was found/);
    for (const [file, text] of [["mods/feed/dodd.module.yaml", "name: ["], ["dodd.config.yaml", "modules: ["]]) {
      put(file, text);
      recheckContributions();
      assert.match(await effect(byJob.id), /not every job definition can be read/, file);
      assert.match(await effect(byRealJob.id), /goes to the job's next run/, file);
      restore(clean);
      recheckContributions();
    }
    recheckContributions(); // else the damaged module files may count for two more seconds
  });
  await check("a module file that can't be read is named, because its requests aren't listed; once it is repaired they are back", async () => {
    const { recheckContributions } = await import("../lib/data/contributions");
    const clean = snapshot(), inbound = async () => { recheckContributions(); const q = await loadReviewQueue(); return [q.items.filter((i) => i.kind === "inbound").map((i) => i.id), q.unread, q.partial]; };
    assert.deepEqual(await inbound(), [["inbound:feed/deploy-1"], [], false]);
    put("mods/feed/dodd.module.yaml", "name: [");
    assert.deepEqual(await inbound(), [[], [{ source: "inbound", reason: "A module doesn't load as it should, so requests may be missing." }], true]);
    restore(clean);
    assert.deepEqual(await inbound(), [["inbound:feed/deploy-1"], [], false]);
  });
  await check("settings and a pack's folder that can't be read are named, in the list and in the count: a request may wait unseen", async () => {
    const { recheckContributions } = await import("../lib/data/contributions");
    const clean = snapshot(), id = "inbound:feed/deploy-1", manifest = at("mods/feed/dodd.module.yaml");
    const seen = async (anew = true) => {
      if (anew) recheckContributions();
      const lists = [await loadReviewQueue(), await loadReviewQueue({ inbound: "cached" })], item = await loadReviewItem(id);
      return [...lists.map((q) => [q.items.some((i) => i.id === id), q.partial, q.unread.map((u) => [u.source, u.reason])]), item.status === "unread" ? item.reason : item.status];
    };
    const named = (reason: string) => [...[0, 1].map(() => [false, true, [["inbound", reason]]]), reason], well = [...[0, 1].map(() => [true, false, []]), "waiting"];
    assert.deepEqual(await seen(), well);
    put("dodd.config.yaml", "moduleRoots: [mods\n");
    assert.deepEqual(await seen(), named("dodd.config.yaml can't be used, so the sources of the packs aren't known. Correct the file, then retry."));
    restore(clean);
    assert.deepEqual(await seen(false), well, "repaired: the list isn't trusted any more, although it is younger than two seconds");
    put("mods/feed/dodd.module.yaml", "name: [");
    assert.deepEqual(await seen(), named("A module doesn't load as it should, so requests may be missing."));
    // A folder that may not be opened: its file isn't found, and asking for it is refused. Windows has no chmod, so the refusal is made up.
    fs.rmSync(manifest);
    const access = fs.accessSync;
    fs.accessSync = (file, mode) => {
      if (path.resolve(String(file)) === path.resolve(manifest)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      access(file, mode);
    };
    try {
      assert.deepEqual(await seen(), named("The folder or file of a pack or module isn't there or can't be read, so its sources may be missing. Put it back or allow Dodd to read it, then retry."));
    } finally {
      fs.accessSync = access;
    }
    restore(clean);
    assert.deepEqual(await seen(false), well, "readable again: as before, at once");
    // The right comes back while the sources answer: only the first look, before the feed is asked, is refused.
    let first = true;
    fs.accessSync = (file, mode) => {
      if (first && path.resolve(String(file)) === path.resolve(manifest)) { first = false; throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }); }
      access(file, mode);
    };
    try {
      const q = await loadReviewQueue();
      assert.deepEqual([first, q.partial, q.unread.map((u) => u.reason)], [false, true, ["The folder or file of a pack or module isn't there or can't be read, so its sources may be missing. Put it back or allow Dodd to read it, then retry."]]);
    } finally {
      fs.accessSync = access;
    }
    assert.deepEqual(await seen(false), well);
  });
  await check("what an item and its actions read: missing, damaged and not allowed are told apart, nothing is written, and once it is fine again all is as before", async () => {
    const { rejectSeveral } = await import("../lib/review-decisions");
    const clean = snapshot(), record = `.dodd/knowledge-updates/${proposed.id}.json`, note = "Name the file.";
    /** As without the rights: a file can't be opened, and nothing in a folder can be looked at. */
    const denied = async <T>(rel: string, run: () => Promise<T>): Promise<T> => {
      const { openSync, readFileSync, readdirSync, writeFileSync, statSync, lstatSync, existsSync } = fs, kept = { openSync, readFileSync, readdirSync, writeFileSync, statSync, lstatSync, existsSync };
      const target = path.resolve(at(rel));
      const refused = (file: unknown) => { const p = path.resolve(String(file)); return p.startsWith(target + path.sep) ? "inside" : p === target ? "itself" : null; };
      for (const op of Object.keys(kept) as (keyof typeof kept)[]) {
        (fs as Record<string, unknown>)[op] = (file: unknown, ...rest: unknown[]) => {
          const why = typeof file === "number" ? null : refused(file);
          if (!why || (why === "itself" && /stat|exists/.test(op))) return (kept[op] as (...a: unknown[]) => unknown)(file, ...rest);
          if (op === "existsSync") return false;
          throw Object.assign(new Error(`EACCES: permission denied, ${op} '${String(file)}'`), { code: "EACCES" });
        };
      }
      syncBuiltinESMExports();
      try { return await run(); } finally { Object.assign(fs, kept); syncBuiltinESMExports(); }
    };
    const see = async (id: string) => { const v = await loadReviewItem(id); return v.status === "unread" ? v.reason : v.status; };
    const update = `update:AA/${proposed.id}`, CANT = "can't be read.";
    const sources: [string, string, string, string | null][] = [
      ["candidate:c-new", ".dodd/lessons/queue.json", `The lesson candidates ${CANT}`, "{"], ["proposal:p-1", ".dodd/proposals/queue.json", `The ideas from sessions ${CANT}`, "{"], [update, record, `This knowledge update ${CANT}`, "{"],
      ["candidate:c-new", ".dodd/lessons", `The lesson candidates ${CANT}`, null], ["proposal:p-1", ".dodd/proposals", `The ideas from sessions ${CANT}`, null], [update, ".dodd/knowledge-updates", `The knowledge updates ${CANT}`, null],
    ];
    for (const [id, rel, reason, damaged] of sources) {
      const ask = reviewRequest(byId(id).actions.find((a) => a.id === "ask-changes")!, { note });
      const states: [string, string, (run: () => Promise<void>) => Promise<void>][] = [["not allowed", reason, (run) => denied(rel, run)]];
      if (damaged) states.push(["damaged", reason, (run) => { put(rel, damaged); return run(); }], ["missing", "unknown", (run) => { fs.rmSync(at(rel)); return run(); }]);
      for (const [state, expected, broken] of states) {
        const what = `${rel} ${state}`, answers: unknown[] = [];
        await broken(async () => {
          assert.equal(await see(id), expected, what);
          if (id === update) {
            for (const call of [ask, reviewRequest(byId(id).actions.find((a) => a.id === "decline")!)]) {
              const r = await send(call);
              assert.ok(r.status >= 400, `${what}: ${JSON.stringify(r)}`);
              answers.push(r);
            }
            return;
          }
          // Without the folder's rights the lock can't be made, which looks like a locked list: a short wait is enough here.
          const r = rejectSeveral({ items: [shown(id)], reason: "No." }, { waitMs: 30 });
          assert.deepEqual([r.done, r.refused.map((x) => x.reason)], [[], [state === "missing" ? "changed" : "error"]], what);
          answers.push(r);
          if (!damaged) return;
          const asked = await send(ask);
          assert.deepEqual([asked.status, asked.body.reason], state === "missing" ? [409, "changed"] : [500, undefined], `${what}: ${JSON.stringify(asked)}`);
          answers.push(asked);
        });
        assert.doesNotMatch(JSON.stringify(answers), /\.dodd|[A-Za-z]:[\\/]|EACCES/, what);
        assert.deepEqual(changed(clean, snapshot()), state === "not allowed" ? [] : [rel], `${what}: nothing is written`);
        assert.ok(state === "not allowed" || (state === "missing" ? !fs.existsSync(at(rel)) : read(rel) === damaged), `${what}: it stays as it is`);
        restore(clean);
        assert.equal(await see(id), "waiting", `${rel} is fine again`);
      }
    }
    // A feedback report. Nobody writes one while it is read, so each state is what the disk says.
    const id = `feedback:${cut}`, folder = ".dodd/feedback", rel = `${folder}/${cut}/report.json`, whole = byId(id).actions.map((a) => reviewRequest(a, { confirm: true }));
    const reports = async () => { const q = await loadReviewQueue(); return [q.items.filter((i) => i.kind === "feedback").map((i) => i.id), q.unread.filter((u) => u.source === "feedback").map((u) => u.reason), q.items.length]; };
    const both = [id, `feedback:${plain}`], others = queue.items.length - 2, UNREAD = `The feedback report ${cut} can't be shown: it`;
    /** What is done to the files, or the path nobody may read. */
    const cases: [string, unknown[], string, number, (() => void) | string][] = [
      ["no folder", [[], [], others], "unknown", 409, () => fs.rmSync(at(folder), { recursive: true })],
      ["no report", [[both[1]], [], others + 1], "unknown", 409, () => fs.rmSync(at(`${folder}/${cut}`), { recursive: true })],
      ["damaged", [[both[1]], [`${UNREAD} is damaged or from a newer Dodd.`], others + 1], `${UNREAD} is damaged or from a newer Dodd.`, 409, () => put(rel, "{")],
      ["not allowed", [[both[1]], [`${UNREAD} can't be read.`], others + 1], `${UNREAD} can't be read.`, 500, rel],
      ["no access to its folder", [[both[1]], [`${UNREAD} can't be read.`], others + 1], `${UNREAD} can't be read.`, 500, `${folder}/${cut}`],
      ["no access to all", [[], ["The feedback reports can't be read."], others], "The feedback reports can't be read.", 500, folder],
    ];
    for (const [what, listed, item, status, broken] of cases) {
      if (typeof broken !== "string") broken();
      const was = snapshot(), under = <T>(run: () => Promise<T>) => (typeof broken === "string" ? denied(broken, run) : run());
      assert.deepEqual(await under(async () => [await reports(), await see(id)]), [listed, item], what);
      assert.deepEqual([changed(was, snapshot()), fs.existsSync(at(folder))], [[], what !== "no folder"], `${what}: reading makes nothing`);
      for (const call of whole) {
        const r = await under(() => send(call));
        assert.ok(r.status === status || (what === "damaged" && r.status === 400), `${what}: ${JSON.stringify(r)}`); // a damaged one can't be kept at all
        assert.doesNotMatch(JSON.stringify(r.body), /\.dodd|[A-Za-z]:[\\/]|EACCES: |made-up/, what);
      }
      assert.deepEqual(changed(was, snapshot()), [], `${what}: Keep and Reject do nothing`);
      restore(clean);
      assert.deepEqual([await reports(), await see(id)], [[both, [], others + 2], "waiting"], `after ${what}: fine again`);
    }

    // The file that an update changes: it can be declined whatever became of it, and the item says what that is.
    const file = "content/projects/aa/a-new.md", word = async () => (await full(update)).item.state.word;
    assert.equal(await denied(file, word), "A file can't be changed here");
    assert.equal(await denied("content/projects/aa", () => see(update)), "The knowledge updates can't be read.", "their sources are looked up in this folder");
    fs.rmSync(at(file));
    assert.equal(await word(), "A file isn't available");
    fs.mkdirSync(at(file)); // a folder where the file belongs
    assert.equal(await word(), "A file can't be changed here");
    fs.rmdirSync(at(file));
    restore(clean);
    // A lesson that can't be read is no merge target, and none that waits; the questions and the lessons' approvals are named.
    const target = "content/vault/lessons/alpha/README.md", targets = async () => (await full("candidate:c-new")).mergeTargets.map((t) => t.id);
    assert.ok((await targets()).includes("alpha") && !(await denied(target, targets)).includes("alpha"));
    for (const [id, rel, says] of [
      ["lesson:beta", "content/vault/lessons/beta/README.md", /^The lessons and their approvals can't be read\.$/], ["lesson:beta", ".dodd/lessons/activations.json", /^Lessons are paused on this machine\./],
      [`question:${byJob.id}`, `.dodd/decisions/${byJob.id}.json`, /can't be shown: its file can't be read\.$/], [`question:${byJob.id}`, ".dodd/decisions", /^The questions can't be read\.$/],
    ] as [string, string, RegExp][]) {
      assert.match(await denied(rel, () => see(id)), says, rel);
      assert.equal(await see(id), "waiting", `${rel} is fine again`);
    }
    // A module file that refused and is readable again has the same date as before. It is new when it refuses: a reading
    // without a fault is kept until the date changes.
    const { recheckContributions } = await import("../lib/data/contributions"), feed = "mods/feed/dodd.module.yaml";
    fs.utimesSync(at(feed), 1, 1);
    const inbound = async () => { recheckContributions(); const q = await loadReviewQueue(); return [q.items.filter((i) => i.kind === "inbound").map((i) => i.id), q.unread]; };
    assert.deepEqual(await denied(feed, inbound), [[], [{ source: "inbound", reason: "A module doesn't load as it should, so requests may be missing." }]]);
    assert.deepEqual([fs.statSync(at(feed)).mtimeMs, await inbound()], [1000, [["inbound:feed/deploy-1"], []]]);
    restore(clean);
    recheckContributions();
    assert.deepEqual(changed(clean, snapshot()), []);
  });
  await check("damaged settings of the projects are named, and so are the knowledge updates, which need them; every other item is still there", async () => {
    const clean = snapshot();
    put("content/tasks/settings.yaml", "projects: [");
    const q = await loadReviewQueue();
    assert.deepEqual(q.unread, [{ source: "project", reason: "The projects' settings can't be read in full, so an item may show no project." }, { source: "update", reason: "The knowledge updates can't be read." }]);
    assert.deepEqual(q.items.map((i) => i.id), queue.items.filter((i) => i.kind !== "update").map((i) => i.id));
    assert.equal(q.items.find((i) => i.id === `question:${byTask.id}`)?.project, null);
    restore(clean);
  });
  await check("on a staging copy a candidate from a memory file offers no Accept and no Merge, which the route refuses there", async () => {
    const clean = snapshot();
    editItem(".dodd/lessons/queue.json", "c-new", (x) => Object.assign(x, { source: { kind: "memory", path: "memory/port.md", memFile: at("memory/port.md") } }));
    const before = (await loadReviewQueue()).items.find((i) => i.id === "candidate:c-new")!;
    assert.deepEqual([before.risk, before.actions.map((a) => a.id)], ["outside", ["accept", "merge", "reject", "ask-changes"]]);
    put(".dodd/staging.json", {});
    const q = await loadReviewQueue(), item = q.items.find((i) => i.id === "candidate:c-new")!;
    assert.deepEqual([item.state.word, item.actions.map((a) => a.id)], ["Not on a staging copy", ["reject", "ask-changes"]]);
    assert.equal((await send(reviewRequest(before.actions[0]))).status, 403);
    assert.equal((await send(reviewRequest(item.actions[0]))).status, 200);
    assert.ok(q.items.filter((i) => i.kind === "proposal").every((i) => !i.actions.some((a) => a.id.startsWith("issue"))), "and nothing can be posted");
    restore(clean);
  });
  await check("revision details say the day in the workspace's time zone, east and west of UTC; a day without a time stays", () => {
    const clean = snapshot();
    const asked = (created: string) => {
      const q = tasks.askDecision(stateDir, { question: `Asked at ${created}?`, options: ["Yes", "No"], asked_by: { kind: "session", ref: SESSION } });
      const file = `.dodd/decisions/${q.id}.json`;
      put(file, { ...JSON.parse(read(file)), created });
      return `question:${q.id}`;
    };
    const feed = JSON.parse(read(".dodd/cache/feed.json"));
    feed.rows[0].age_iso = "2026-12-09";
    put(".dodd/cache/feed.json", feed);
    const ids = [asked("2026-12-10T20:00:00.000Z"), asked("2026-12-10T05:00:00.000Z"), "inbound:feed/deploy-1"];
    // A process of its own for each zone: the dashboard resolves its zone once.
    const days = (zone: string) => {
      const code = `import("./lib/data/review-item.ts").then(async (m) => {
        const days = [];
        for (const id of JSON.parse(process.env.IDS)) {
          const v = await (m.loadReviewItem ?? m.default.loadReviewItem)(id);
          days.push(v.revision?.find((f) => f.label === "Asked" || f.label === "Last activity")?.value ?? v.status);
        }
        console.log("DAYS " + JSON.stringify(days));
        process.exit(0);
      })`;
      const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "-e", code], { cwd: APP, env: { ...process.env, TZ: zone, IDS: JSON.stringify(ids) }, encoding: "utf8" });
      const line = run.stdout.split("\n").find((l) => l.startsWith("DAYS "));
      assert.ok(line, `no answer: ${run.stderr.slice(-800)}`);
      return JSON.parse(line.slice(5));
    };
    assert.deepEqual(days("Pacific/Kiritimati"), ["2026-12-11", "2026-12-10", "2026-12-09"], "UTC+14");
    assert.deepEqual(days("Pacific/Pago_Pago"), ["2026-12-10", "2026-12-09", "2026-12-09"], "UTC-11");
    restore(clean);
  });
  closeContentWatchers();
  console.log(`review queue route: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/jobs")).getJobsService().close();
  for (const dir of [workspace, ghDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
