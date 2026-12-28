// @selftest react-server
// The feed on a made-up workspace (lib/data/feed.ts, GET /api/feed): every type with who, project and
// address; each writer called the way it is really called, so that "me" holds only what the dashboard's page
// sent; each new line once and never for a refused change; paging over a month end; each source broken in
// turn. Temp workspace only. The MCP server's two transports are in services/mcp/src/activity-actor.selftest.ts.
//
//   node --conditions=react-server --import tsx scripts/feed.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Feed, FeedQuery, FeedRow } from "@dodd/tasks";
// @ts-expect-error plain ESM fixture without type declarations
import { installContractPack } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const fx = installContractPack("dodd-feed-");
const workspace: string = fx.ws;
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_SESSION_SOURCE: "workspace" });
for (const key of ["DODD_ACTOR", "DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text), { mode: rel.startsWith(".dodd/") ? 0o600 : 0o666 });
};
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const logged = () => fs.readdirSync(at(".dodd/activity")).sort().flatMap((f) => fs.readFileSync(at(`.dodd/activity/${f}`), "utf8").trim().split("\n")).map((l) => JSON.parse(l) as { kind: string; ref?: string; actor?: string; via?: string; title: string });
const count = (kind: string, ref?: string) => (fs.existsSync(at(".dodd/activity")) ? logged().filter((l) => l.kind === kind && (ref === undefined || l.ref === ref)).length : 0);

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`[feed selftest] OK   ${name}`); };

async function main() {
  put("dodd.config.yaml", `moduleRoots:\n  - ${String(fx.moduleRoot).replace(/\\/g, "/")}\njobs:\n  notes-digest:\n    enabled: true\n`);
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  put("content/missions/2026-12-01-launch/README.md", "---\ntype: mission\ntitle: Launch\nstatus: draft\nproject: BB\n---\n\nPlan.\n");
  put("content/roadmaps/plan/roadmap.yaml", "title: Plan\nproject: AA\nstreams:\n  - id: core\n    title: Core\n    phases:\n      - title: Now\n        items:\n          - { id: S-1, title: Build the feed, status: todo }\n          - { id: S-2, title: Ship it, status: todo }\n");

  const tasks = await import("@dodd/tasks");
  const { loadFeed } = await import("../lib/data/feed");
  const { GET } = await import("../app/api/feed/route");
  const stateDir = at(".dodd"), contentDir = at("content");
  const store = tasks.openTaskStore({ contentDir, stateDir });
  /** A capture that doesn't see the names in the trash. */
  const captureAgain = (text: string) => {
    const trash = at("content/.trash/inbox");
    fs.renameSync(trash, `${trash}-away`);
    try {
      return tasks.captureNote(contentDir, text);
    } finally {
      fs.renameSync(`${trash}-away`, trash);
    }
  };
  const get = async (query = "") => {
    const r = await GET(new Request(`http://127.0.0.1/api/feed${query}`));
    return { status: r.status, cache: r.headers.get("cache-control"), body: (await r.json()) as Feed & { error?: string } };
  };
  const all = async (query: FeedQuery = {}) => loadFeed({ limit: 500, ...query });

  await check("a fresh workspace: an empty feed, nothing unread; a bad query is refused", async () => {
    const r = await get();
    assert.deepEqual([r.status, r.cache, r.body], [200, "no-store", { rows: [], next: null, partial: false, unread: [] }]);
    assert.equal((await get("?limit=500")).status, 400);
  });

  // ---- the dashboard's own server: routes called over HTTP, as a browser page and as a script call them
  (await import("../lib/page-requests")).markPageRequests();
  type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
  const routes = new Map<string, Handler>();
  for (const [url, file] of [["/api/tasks", "tasks"], ["/api/proposals", "proposals"], ["/api/lessons/candidates", "lessons/candidates"], ["/api/activation", "activation"], ["/api/missions/move", "missions/move"]]) {
    routes.set(url!, ((await import(`../app/api/${file}/route`)) as { POST: Handler }).POST);
  }
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    // Anything else on this PC may call a port of the system's range: it gets a 404.
    const route = routes.get(req.url!);
    if (typeof route !== "function") return void res.writeHead(404).end();
    const r = await route(new Request(`http://${req.headers.host}${req.url}`, { method: "POST", headers: req.headers as Record<string, string>, body }), { params: Promise.resolve({}) });
    res.writeHead(r.status);
    res.end(await r.text());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const host = `127.0.0.1:${(server.address() as { port: number }).port}`;
  const send = (url: string, body: object, browser = true) => new Promise<number>((done, failed) => {
    const headers = { "content-type": "application/json", ...(browser ? { origin: `http://${host}`, "sec-fetch-site": "same-origin" } : {}) };
    const req = http.request(`http://${host}${url}`, { method: "POST", headers }, (res) => { res.resume(); res.on("end", () => done(res.statusCode!)); });
    req.on("error", failed);
    req.end(JSON.stringify(body));
  });

  const idea = (cid: string) => ({ cid, status: "pending", source: { kind: "report", path: "ops-runs/dodd-improve/2026-12/x.md", date: "2026-12-01" }, draft: { title: `Idea ${cid}`, summary: "Do it.", layer: "core", evidence: [] }, mentions: [], created: ago(600) });
  put(".dodd/proposals/queue.json", { version: 1, seen: {}, backfilled: null, items: [idea("p-one"), idea("p-two")] });
  put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [{ cid: "c-no", status: "pending", source: { kind: "log", path: "missions/general/sessions/x/summary.md" }, draft: { title: "Guess the port", summary: "Never.", category: "action", triggers: { prompt: ["port"] } }, why: "", created: ago(600) }] });

  await check("the dashboard's page is me; the same route called by a script or an agent is not", async () => {
    assert.equal(await send("/api/tasks", { title: "Made on the page", project: "AA" }), 201);
    assert.equal(await send("/api/tasks", { title: "Made by a script", project: "AA" }, false), 201);
    assert.equal(await send("/api/missions/move", { slug: "2026-12-01-launch", toStatus: "active" }), 200);
    assert.deepEqual(logged().map((l) => [l.kind, l.actor, l.via ?? null]), [["task.created", "dashboard", "page"], ["task.created", "api", null], ["mission.status", "dashboard", "page"]]);
  });

  await check("a decision on a Review route is one line; a refused one is none", async () => {
    assert.equal(await send("/api/proposals", { cid: "p-one", action: "reject" }), 200);
    assert.equal(await send("/api/proposals", { cid: "p-one", action: "reject" }), 409);
    assert.equal(await send("/api/proposals", { cid: "p-two", action: "task" }, false), 200);
    assert.equal(await send("/api/proposals", { cid: "nothing", action: "reject" }), 404);
    assert.equal(await send("/api/lessons/candidates", { cid: "c-no", action: "reject" }), 200);
    assert.equal(count("review.rejected", "proposal:p-one"), 1);
    assert.deepEqual([count("review.task", "proposal:p-two"), count("review.rejected", "proposal:nothing"), count("review.rejected", "candidate:c-no")], [1, 0, 1]);
    // The same request again answers 200 and records again: the feed still shows one row.
    assert.equal(await send("/api/lessons/candidates", { cid: "c-no", action: "reject" }), 200);
    assert.equal((await all({ type: ["review"] })).rows.filter((r) => r.id === "review.rejected:candidate:c-no").length, 1);

    const activation = await import("@dodd/activation");
    const skill = (text: string) => put(".claude/skills/one/SKILL.md", `---\nname: one\ndescription: Use it.\n---\n\n${text}\n`);
    skill("First.");
    activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])) });
    skill("Second.");
    const g = activation.pendingGroups(workspace).groups.find((x) => x.group === "skill:claude/one")!;
    const body = { action: "approve", group: g.group, expectedCurrentDigest: g.current!.digest, expectedApprovedDigest: g.approved!.effectiveDigest, confirmed: true };
    assert.equal(await send("/api/activation", body, false), 403);
    assert.equal(count("review.approved"), 0);
    assert.equal(await send("/api/activation", body), 200);
    assert.equal(await send("/api/activation", body), 200);
    assert.equal(count("review.approved", "activation:skill:claude/one"), 1);
  });

  await check("a roadmap step that changed its status is one line; a note, a refusal and a repeat are none", async () => {
    const { updateRoadmapStep } = await import("@dodd/roadmaps");
    const step = { contentDir, stateDir, slug: "plan", streamId: "core", stepId: "S-1" };
    tasks.withActivityActor("codex", () => updateRoadmapStep({ ...step, status: "in-progress" }), "mcp");
    updateRoadmapStep({ ...step, note: "Half built." });
    updateRoadmapStep({ ...step, status: "in-progress" });
    assert.throws(() => updateRoadmapStep({ ...step, status: "done" }), /proof/);
    assert.equal(count("roadmap.step"), 1);
  });

  const question = tasks.askDecision(stateDir, { question: "Keep the log?", options: ["Yes", "No"], asked_by: { kind: "session", ref: "someone" } });
  await check("a withdrawn question is one line, a second withdrawal none", () => {
    tasks.withdrawDecision(stateDir, question.id, "not needed");
    tasks.withdrawDecision(stateDir, question.id, "not needed");
    assert.equal(count("decision.withdrawn", question.id), 1);
  });

  await check("a round of questions has the project it names, else the one of its task, and leads to its page", async () => {
    const { askRound } = await import("@dodd/tasks/rounds"), task = store.create({ title: "Asks a round", project: "AA" });
    const ask = (more: object) => askRound(stateDir, { title: "How it starts", settles: "The start.", questions: [{ question: "Which way?", kind: "text" }], ...more }).id;
    const [named, byTask, neither] = [ask({ project: "BB", asked_by: { kind: "task", ref: task.id } }), ask({ asked_by: { kind: "task", ref: task.id } }), ask({ asked_by: { kind: "session", ref: "someone" } })];
    const { rows } = await all({ type: ["review"] });
    assert.deepEqual([named, byTask, neither].map((id) => { const r = rows.find((x) => x.ref === id)!; return [r.event, r.project, r.href]; }),
      [["round.asked", "BB", `/review/round/${named}`], ["round.asked", "AA", `/review/round/${byTask}`], ["round.asked", null, `/review/round/${neither}`]]);
  });

  const env = { ...process.env };
  const run = (args: string[]) => spawnSync(process.execPath, ["--import", "tsx", ...args], { cwd: path.join(ROOT, "services", "jobs"), env, encoding: "utf8", timeout: 60_000 });
  const service = (await import("../lib/jobs")).getJobsService();
  await check("a job's script and the command line are named, never me", async () => {
    const writer = at("writer.mjs"), jobDir = path.join(fx.moduleDir, "jobs", "notes-digest");
    fs.writeFileSync(writer, `const t = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, "packages", "tasks", "src", "index.ts")).href)});\nt.captureNote(${JSON.stringify(contentDir)}, "From a job script");\n`);
    fs.writeFileSync(path.join(jobDir, "run.mjs"), `import { spawnSync } from "node:child_process";\nconst r = spawnSync(process.execPath, ["--import", "tsx", ${JSON.stringify(writer)}], { cwd: ${JSON.stringify(path.join(ROOT, "services", "jobs"))}, stdio: "inherit" });\nprocess.exit(r.status ?? 1);\n`);
    const { triggerJob } = await import("@dodd/jobs");
    await triggerJob(service, "notes-digest");
    const cli = run(["src/cli.ts", "disable", "notes-digest"]);
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(logged().filter((l) => l.kind === "inbox.captured" || l.kind.startsWith("job.")).map((l) => [l.kind, l.actor, l.via ?? null]), [["inbox.captured", "scheduler", null], ["job.disabled", "cli", null]]);
    const me = (await all({ who: ["me"] })).rows.map((r) => r.title.replace(/^[A-Z]+-\d+ /, "")).sort();
    assert.deepEqual(me, ["Guess the port", "Guess the port", "Idea p-one", "Launch", "Made on the page", "Skill claude/one"].filter((t, i, a) => a.indexOf(t) === i));
  });

  await check("a lesson that still waits after an accept is not recorded as approved", async () => {
    const lessons = await import("@dodd/lessons");
    lessons.approveCurrentLessons(workspace, { expected: {} });
    const item = (cid: string, title: string) => ({ cid, status: "pending", source: { kind: "log", path: "missions/general/sessions/x/summary.md" }, draft: { title, summary: "Do it.", category: "action", triggers: { prompt: [cid] } }, why: "", created: ago(600) });
    put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [item("c-script", "Count the rows"), item("c-page", "Read the whole list")] });
    assert.equal(await send("/api/lessons/candidates", { cid: "c-script", action: "accept" }, false), 200);
    assert.equal(await send("/api/lessons/candidates", { cid: "c-page", action: "accept" }), 200);
    assert.deepEqual([count("review.approved", "candidate:c-script"), count("review.approved", "candidate:c-page")], [0, 1]);
  });

  // ---- what is read from the stores that keep it, and old lines
  const SESSION = "11111111-2222-4333-8444-555555555555";
  put(`.dodd/provider-homes/claude/projects/p/${SESSION}.jsonl`, `${JSON.stringify({ type: "user", sessionId: SESSION, cwd: workspace, timestamp: ago(30), message: { role: "user", content: "Plan the launch of the feed, with every source it has" } })}\n`);
  fs.appendFileSync(at(`.dodd/activity/${ago(29).slice(0, 7)}.jsonl`), `${JSON.stringify({ at: ago(29), kind: "session.started", ref: SESSION, title: "Session 11111111 started (claude-code) in p", actor: "hook" })}\n`);
  const sessionTask = store.create({ title: "Linked", project: "AA" });
  store.linkSession(sessionTask.id, SESSION);
  put(".dodd/updates/history/a.json", { schema: 1, source: "updater", attempt: "a1", state: "updated", startedAt: ago(50), at: ago(45), what: ["core 0.1.0 -> 0.2.0"] });
  const old = new Date(Date.now() - 45 * 86_400_000).toISOString();
  put(`.dodd/activity/${old.slice(0, 7)}.jsonl`, [
    { at: old, kind: "task.created", ref: "T-0901", title: "An old line that says dashboard", actor: "dashboard" },
    { at: old, kind: "task.status", ref: "T-0901", title: "An old line without an actor" },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n" + '{"at":"cut');

  const one = (rows: FeedRow[], match: (r: FeedRow) => boolean) => {
    const found = rows.filter(match);
    assert.equal(found.length, 1, JSON.stringify(found));
    const r = found[0]!;
    return [r.type, r.who, r.whoLabel, r.project, r.href];
  };
  await check("every type has its who, project and address; a session is listed once; old lines claim nobody", async () => {
    const { rows, unread } = await all();
    assert.deepEqual(unread, []);
    const page = tasks.openTaskStore({ contentDir, stateDir }).list().find((t) => t.title === "Made on the page")!;
    assert.deepEqual(one(rows, (r) => r.title.endsWith("Made on the page")), ["task", "me", null, "AA", `/tasks?task=${page.id}`]);
    assert.deepEqual(one(rows, (r) => r.type === "mission"), ["mission", "me", null, "BB", "/missions/2026-12-01-launch"]);
    assert.deepEqual(one(rows, (r) => r.type === "roadmap"), ["roadmap", "agent", "Codex", "AA", "/roadmaps/plan#stream-core"]);
    assert.deepEqual(one(rows, (r) => r.title === "Skill claude/one"), ["review", "me", null, null, "/review?tab=history&item=activation%3Askill%3Aclaude%2Fone"]);
    assert.deepEqual(one(rows, (r) => r.title === "Keep the log?" && r.detail === "not needed"), ["review", null, null, null, `/review?tab=history&item=question%3A${question.id}`]);
    assert.deepEqual(one(rows, (r) => r.type === "session"), ["session", "agent", "Claude Code", "AA", `/sessions?session=claude:${SESSION}`]);
    assert.deepEqual(one(rows, (r) => r.type === "inbox").slice(0, 4), ["inbox", "job", "Scheduler", null]);
    assert.deepEqual(one(rows, (r) => r.type === "job" && r.href!.includes("&run=")).slice(0, 4), ["job", "job", "notes-digest", null]);
    assert.deepEqual(one(rows, (r) => r.type === "release"), ["release", null, null, null, "/system?tab=versions"]);
    for (const title of ["An old line that says dashboard", "An old line without an actor"]) assert.equal(one(rows, (r) => r.title === title)[1], null);
    assert.equal((await all({ since: "30d" })).rows.some((r) => r.title.startsWith("An old line")), false);
  });

  await check("a job's session whose transcript is gone is no agent's session", async () => {
    const JOB_SESSION = "22222222-3333-4444-8555-666666666666";
    const [ran] = service.store.runsSince("notes-digest", ago(60));
    service.store.setRunUsage(ran!.id, { costUsd: 0, deniedTools: [], sessionId: JOB_SESSION });
    tasks.recordActivity(stateDir, { kind: "session.started", ref: JOB_SESSION, title: "Session 22222222 started (claude-code) in p", actor: "hook" });
    assert.deepEqual((await all({ type: ["session"] })).rows.map((r) => r.href), [`/sessions?session=claude:${SESSION}`]);
  });

  await check("a knowledge update over 8 MB is answered", async () => {
    const { POST } = await import("../app/api/knowledge-updates/route");
    let left = 9;
    const body = new ReadableStream<Uint8Array>({ pull: (c) => (left-- ? c.enqueue(new Uint8Array(1024 * 1024).fill(32)) : c.close()) });
    const answer = POST(new Request("http://127.0.0.1/api/knowledge-updates", { method: "POST", headers: { "content-type": "application/json" }, body, duplex: "half" } as RequestInit));
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(done, 10_000, null)));
    assert.equal((await Promise.race([answer, late]))?.status, 413);
    clearTimeout(timer);
  });

  await check("pages of the route give every row once, over a month end and with new rows in between", async () => {
    const whole = (await all()).rows.map((r) => r.id);
    const seen: string[] = [];
    let before: string | null = null;
    for (let page = 0; page < 40; page++) {
      const r: Awaited<ReturnType<typeof get>> = await get(`?limit=3${before ? `&before=${before}` : ""}`);
      seen.push(...r.body.rows.map((row) => row.id));
      tasks.recordActivity(stateDir, { kind: "inbox.captured", ref: `inbox/new-${page}.md`, title: "Arrived meanwhile" });
      if (!(before = r.body.next)) break;
    }
    assert.deepEqual(seen, whole);
    assert.deepEqual((await get("?type=task&who=me&project=AA&q=page")).body.rows.map((r) => r.title.replace(/^[A-Z]+-\d+ /, "")), ["Made on the page"]);
  });

  await check("a row says what happened and to which record, by the real writers", async () => {
    const wait = () => new Promise((done) => setTimeout(done, 5));
    const rows = async () => (await all()).rows;
    const of = async (ref: string) => (await rows()).filter((r) => r.ref === ref).map((r) => [r.event, r.change]).reverse();

    // A comment that reads like a change of status, on a task of a project called "notes".
    const task = store.create({ title: "Events", project: "notes" });
    await wait();
    tasks.addComment(store, contentDir, stateDir, task.id, { text: "-> done", author: { kind: "me" } });
    for (const status of ["doing", "blocked", "done", "todo"]) {
      await wait();
      store.update(task.id, { status });
    }
    assert.deepEqual(await of(task.id), [
      ["task.created", null], ["task.comment", null],
      ["task.status", { from: "todo", to: "doing" }], ["task.status", { from: "doing", to: "blocked" }],
      ["task.closed", { from: "blocked", to: "done" }], ["task.reopened", { from: "done", to: "todo" }],
    ]);

    // A custom property alone, then the note's name used again: the old note's rows name and open nothing. Capture gives no name twice on
    // a day now, but older logs have such notes, and a person can make one.
    const note = tasks.captureNote(contentDir, "Reused name");
    await wait();
    tasks.updateNote(contentDir, note.id, { fields: { mood: "good" } });
    assert.deepEqual(await of(note.id), [["inbox.captured", null], ["inbox.edited", { fields: ["property:mood"] }]]);
    const open = `/inbox?note=${encodeURIComponent(note.id)}`;
    const reused = async () => (await rows()).filter((r) => r.title === "Reused name").map((r) => [r.event, r.ref, r.href]).reverse();
    assert.deepEqual(await reused(), [["inbox.captured", note.id, open], ["inbox.edited", note.id, open]]);
    await wait();
    tasks.trashNote(contentDir, note.id);
    await wait();
    assert.equal(captureAgain("Reused name").id, note.id);
    assert.deepEqual(await reused(), [["inbox.captured", null, null], ["inbox.edited", null, null], ["inbox.deleted", null, null], ["inbox.captured", note.id, open]]);

    // Two questions with one beginning, and an answer that is withdrawn later.
    const ask = (end: string) => tasks.askDecision(stateDir, { question: `${"Which of the two ".repeat(20)}${end}`, options: ["Yes", "No"], asked_by: { kind: "session", ref: "someone" } });
    const [first, second] = [ask("first?"), ask("second?")];
    const both = (await rows()).filter((r) => r.ref === first.id || r.ref === second.id);
    assert.deepEqual([new Set(both.map((r) => r.title)).size, both.map((r) => r.ref).sort()], [1, [first.id, second.id].sort()]);
    const claim = (n: string) => ({ expected: tasks.answerPreconditionOf(tasks.getDecision(stateDir, first.id)!), requestId: `request-${n}` });
    await wait();
    tasks.claimAnswer(stateDir, first.id, { ...claim("one"), choice: "Yes" });
    await wait();
    tasks.claimWithdrawal(stateDir, first.id, { ...claim("two"), reason: "changed my mind" });
    assert.deepEqual((await of(first.id)).map(([event]) => event), ["decision.asked", "decision.answered", "decision.withdrawn"]);

    for (const reason of ["open 'C:\\Users\\name\\my files\\a.json'", "open '/home/user/ws/b.json'", "open '\\\\server\\share\\c.json'"]) {
      service.store.recordSkip({ jobName: "notes-digest", trigger: "manual", reason });
      await wait();
    }
    const skipped = (await rows()).filter((r) => r.event === "job.skipped").map((r) => [r.ref, r.detail]).reverse();
    assert.deepEqual(skipped, ["a", "b", "c"].map((name) => ["notes-digest", `open '${name}.json'`]));
  });

  await check("what can't be known for certain isn't claimed: old lines, statuses that left the settings, a name used twice", async () => {
    const wait = () => new Promise((done) => setTimeout(done, 5));
    const titled = async (title: string) => (await all()).rows.filter((r) => r.title === title).reverse();
    const events = async (title: string) => (await titled(title)).map((r) => r.event);
    // A line as 0.65.0 writes it.
    const old = (line: object, when = new Date().toISOString()) => fs.appendFileSync(at(`.dodd/activity/${when.slice(0, 7)}.jsonl`), `${JSON.stringify({ ...line, at: when, actor: "dashboard" })}\n`);

    // Switching a job off and withdrawing a question were written as "enabled" and "answered".
    for (const state of ["off", "on"]) old({ kind: "job.enabled", ref: "notes-digest", title: `Old digest switched ${state}`, href: "/pulse?job=notes-digest" });
    assert.deepEqual([await events("Old digest switched off"), await events("Old digest switched on")], [["job.disabled"], ["job.enabled"]]);
    const ask = (question: string) => tasks.askDecision(stateDir, { question, options: ["Yes", "No"], asked_by: { kind: "session", ref: "someone" } });
    const claim = (id: string) => ({ expected: tasks.answerPreconditionOf(tasks.getDecision(stateDir, id)!), requestId: `request-${id}` });
    const [taken, numbered, plain] = [ask("Taken back?"), ask("Numbered answer?"), ask("Plain answer?")];
    await wait();
    tasks.claimWithdrawal(stateDir, taken.id, { ...claim(taken.id), reason: "not needed now" });
    tasks.claimAnswer(stateDir, numbered.id, { ...claim(numbered.id), choice: "Yes" });
    tasks.answerDecision(stateDir, plain.id, "No");
    for (const [title, ref, detail] of [["Old withdrawal", taken.id, "not needed now"], ["Old numbered", numbered.id, "Yes"], ["Old plain", plain.id, "No"], ["Old, another answer", numbered.id, "No"], ["Old, question gone", "Q-000000gone", "Yes"]]) {
      old({ kind: "decision.answered", ref, title, detail });
    }
    const ends = async () => Promise.all(["Old withdrawal", "Old numbered", "Old plain", "Old, another answer", "Old, question gone"].map(async (t) => (await events(t))[0]));
    assert.deepEqual(await ends(), ["decision.withdrawn", "decision.answered", "decision.answered", "decision.closed", "decision.closed"]);
    // A new line carries its kind and isn't looked up.
    fs.rmSync(at(`.dodd/decisions/${plain.id}.json`));
    assert.deepEqual([(await ends())[2], await events("Plain answer?")], ["decision.closed", ["decision.asked", "decision.answered"]]);

    // The line keeps what its statuses counted as; an older one needs both to be in the settings still.
    const moved = store.create({ title: "Status story" });
    store.update(moved.id, { status: "done" });
    const written = fs.readFileSync(at(`.dodd/activity/${new Date().toISOString().slice(0, 7)}.jsonl`), "utf8").trim().split("\n").at(-1)!;
    assert.deepEqual((JSON.parse(written) as { categories?: object }).categories, { from: "open", to: "closed" });
    await wait(); // rows of one millisecond have no order among themselves
    old({ kind: "task.status", ref: moved.id, title: "Old move", detail: "todo -> done" });
    await wait();
    old({ kind: "task.status", ref: moved.id, title: "Old move, status gone", detail: "done -> shipped" });
    const story = async () => (await all()).rows.filter((r) => r.ref === moved.id && r.event !== "task.created").map((r) => [r.title.replace(`${moved.key ?? moved.id} `, ""), r.detail, r.event]).reverse();
    // Whatever name a line has, the row has the task's; and a status its label.
    assert.deepEqual(await story(), [["Status story", "To do -> Done", "task.closed"], ["Status story", "To do -> Done", "task.closed"], ["Status story", "Done -> Shipped", "task.status"]]);
    const settingsBefore = fs.readFileSync(at("content/tasks/settings.yaml"), "utf8");
    put("content/tasks/settings.yaml", `${settingsBefore}statuses:\n  - {id: todo, label: To do, category: open}\n  - {id: done, label: Done, category: active}\n  - {id: dropped, label: Dropped, category: closed}\n`);
    assert.deepEqual((await story()).map((r) => r[2]), ["task.closed", "task.status", "task.status"]);
    put("content/tasks/settings.yaml", settingsBefore);

    // A name used twice: a ref and an address only for the note the line was written about.
    const first = tasks.captureNote(contentDir, "Twice");
    await wait();
    tasks.trashNote(contentDir, first.id);
    await wait();
    const second = captureAgain("Twice");
    await wait();
    const third = tasks.captureNote(contentDir, "Twice");
    await wait();
    // The trash has the first one's name already, so the second takes the third's there.
    assert.equal(tasks.trashNote(contentDir, second.id), third.id);
    const twice = async () => (await titled("Twice")).map((r) => [r.event, r.ref]);
    assert.deepEqual([second.id === first.id, await twice()], [true, [["inbox.captured", null], ["inbox.deleted", null], ["inbox.captured", null], ["inbox.captured", third.id], ["inbox.deleted", null]]]);
    await wait();
    tasks.restoreNote(contentDir, first.id);
    assert.deepEqual((await twice()).map(([, ref]) => ref), [first.id, first.id, null, third.id, null, first.id]);

    // Of older lines only a capture can be told, by its own time.
    const kept = tasks.captureNote(contentDir, "Kept since");
    old({ kind: "inbox.captured", ref: kept.id, title: "Old capture" }, kept.captured);
    old({ kind: "inbox.captured", ref: kept.id, title: "Old capture, another note" }, new Date(Date.parse(kept.captured) - 2000).toISOString());
    old({ kind: "inbox.edited", ref: kept.id, title: "Old edit", detail: "content", href: `/library?item=${encodeURIComponent(kept.id)}` });
    const refs = async (title: string) => (await titled(title)).map((r) => [r.ref, r.href, r.change]);
    const open = `/inbox?note=${encodeURIComponent(kept.id)}`;
    assert.deepEqual([(await refs("Kept since")).slice(0, 1), await refs("Old capture, another note"), await refs("Old edit")], [[[kept.id, open, null]], [[null, null, null]], [[null, null, { fields: ["text"] }]]]);

    // The list is a list: a property may be called anything a property may be called.
    const edited = tasks.updateNote(contentDir, kept.id, { title: "Listed", fields: { content: "a", name: "b" }, body: "words", name: "listed" });
    assert.deepEqual((await titled("Listed")).map((r) => [r.ref, r.change]), [[edited.id, { fields: ["title", "property:content", "property:name", "text", "name"] }]]);
    // An archived note is there, but the Inbox can't open it.
    await wait();
    const archived = tasks.archiveNote(contentDir, edited.id);
    assert.deepEqual((await titled("Listed")).map((r) => [r.event, r.ref, r.href]), [["inbox.edited", null, null], ["inbox.archived", archived, null]]);
    // A note without a capture time can't be told from another of its name.
    put("content/inbox/by-hand.md", "---\ntitle: By hand\n---\n\nText.\n");
    tasks.updateNote(contentDir, "inbox/by-hand.md", { fields: { mood: "ok" } });
    assert.deepEqual(await refs("By hand"), [[null, null, { fields: ["property:mood"] }]]);
  });

  await check("a source that can't be read is named, and the others stay", async () => {
    const named = async () => {
      const feed = await all();
      return { sources: feed.unread.map((u) => u.source).sort(), types: new Set(feed.rows.map((r) => r.type)), partial: feed.partial, reasons: feed.unread.map((u) => u.reason).join(" ") };
    };
    put(".dodd/updates/history/b.json", "{");
    let got = await named();
    assert.deepEqual([got.sources, got.partial, got.types.has("release"), got.types.has("task")], [["releases"], true, true, true]);
    fs.rmSync(at(".dodd/updates/history/b.json"));

    put(".dodd/upgrades/c.json", { schema: 1, source: "cli", state: "updated", at: ago(40), after: {} });
    got = await named();
    assert.deepEqual([got.sources, got.types.has("release"), got.types.has("task")], [["releases"], true, true]);
    fs.rmSync(at(".dodd/upgrades/c.json"));

    fs.mkdirSync(at(".dodd/activity/2026-01.jsonl"));
    got = await named();
    assert.deepEqual([got.sources, got.types.has("task"), got.types.has("release")], [["activity"], true, true]);
    fs.rmdirSync(at(".dodd/activity/2026-01.jsonl"));

    fs.rmSync(at("content/missions/2026-12-01-launch/README.md"));
    fs.mkdirSync(at("content/missions/2026-12-01-launch/README.md"));
    got = await named();
    assert.deepEqual([got.sources, got.types.has("mission")], [["missions"], true]);
    fs.rmdirSync(at("content/missions/2026-12-01-launch/README.md"));

    fs.renameSync(at(".dodd/provider-homes/claude/projects"), at(".dodd/provider-homes/claude/kept"));
    put(".dodd/provider-homes/claude/projects", "not a folder");
    got = await named();
    assert.ok(got.sources.includes("sessions"), JSON.stringify(got.sources));
    assert.ok(got.types.has("task") && got.types.has("job"));
    fs.rmSync(at(".dodd/provider-homes/claude/projects"));

    service.store.close();
    got = await named();
    assert.deepEqual([got.sources, got.types.has("task"), got.types.has("release")], [["jobs"], true, true]);
    assert.ok(!got.reasons.includes(workspace), "no path in a reason");
  });

  server.close();
  console.log(`[feed selftest] ${passed} passed`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fx.cleanup();
    } catch {
      /* a handle on Windows; the temp folder is left */
    }
    process.exit(process.exitCode ?? 0);
  });
