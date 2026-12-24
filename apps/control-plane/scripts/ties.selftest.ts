// @selftest react-server
// The ties on a made-up workspace (lib/ties.ts, lib/data/ties.ts, GET /api/ties): what waits and which agents work,
// per project, mission and roadmap step, and every source missing, damaged and not allowed. Temp workspace only.
// "Not allowed" is a read in a child process of this file, with ops/scripts/lib/fault-preload.mjs.
//
//   node --conditions=react-server --import tsx scripts/ties.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CHILD = process.env.TIES_ASK === "1";
const workspace = CHILD ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(tmpdir(), "dodd-ties-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

let passed = 0, failed = 0;
const check = async (name: string, fn: () => unknown) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    process.exitCode = 1;
    console.log(`  FAIL  ${name}\n${(error as Error).message.split("\n").slice(0, 12).join("\n")}`);
  }
};

const ALPHA = "2026-01-01-alpha", BETA = "2026-01-02-beta";
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const MINE = id(1), BOTH = id(2), IN_ALPHA = id(3), TWICE = id(4);
const log = (mission: string, slug: string) => `missions/${mission}/sessions/2026-01-03-${slug}/summary.md`;
const logged = (mission: string, slug: string, session: string) =>
  put(`content/${log(mission, slug)}`, `---\nsession_id: ${session}\nharness: claude-code\nstatus: completed\n---\n\n# The ${slug} session\n`);

/** The child's part: two reads of the workspace as it is, printed, and how many calls had failed after the first. */
async function ask() {
  const { loadTies } = await import("../lib/data/ties");
  const one = await loadTies(), log = process.env.DODD_FAULT_LOG;
  const calls = log && fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").length - 1 : 0;
  process.stdout.write(`\n${JSON.stringify([one, await loadTies(), calls])}\n`);
}

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  for (const m of [ALPHA, BETA]) put(`content/missions/${m}/README.md`, `---\nstatus: active\n---\n\n# ${m}\n`);
  put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\nrepos:\n  - {id: core, remote: Example/Atlas}\n  - {id: tools, remote: Example/Tools.git}\n");
  // Older Worktrees profiles name their project by `project`. One without a repository, or a key nobody has, is normal.
  put("content/projects/beacon/project.yaml", "project: BB\nrepos:\n  - {name: app, remote: Example/Beacon}\n  - {name: local}\n  - null\n");
  put("content/projects/other/project.yaml", "project: NOBODY\nrepos:\n  - {name: app, remote: example/unknown}\n");
  put("content/projects/bare/project.yaml", "project: BB\n");
  for (const [mission, slug, session] of [["general", "mine", MINE], ["general", "both", BOTH], [ALPHA, "inside", IN_ALPHA]]) logged(mission, slug, session);

  const tasks = await import("@dodd/tasks");
  const stateDir = at(".dodd"), store = tasks.openTaskStore({ contentDir: at("content"), stateDir });
  const asking = store.create({ title: "Which port", project: "AA", links: [`[[${ALPHA}]]`] });
  const worked = store.create({ title: "Build it", project: "AA", links: [`[[${ALPHA}]]`], sessions: [MINE] });
  const first = store.create({ title: "One side", links: [`[[${ALPHA}]]`], sessions: [BOTH] });
  store.create({ title: "Other side", links: [`[[${BETA}]]`], sessions: [BOTH] });

  const question = tasks.askDecision(stateDir, { question: "Use the new port?", options: ["Yes", "No"], asked_by: { kind: "task", ref: asking.id } }, { resolveTask: tasks.taskResolver(store) });
  const loose = tasks.askDecision(stateDir, { question: "Run it twice?", options: ["Yes", "No"], asked_by: { kind: "job", ref: "nightly" } });
  const candidate = (cid: string, file: string, created: string) => ({ cid, status: "pending", source: { kind: "log", path: file, session: "s", date: "2026-01-03" }, draft: { title: cid, summary: `${cid}, always.`, category: "action", triggers: { prompt: ["port"] } }, why: "", created });
  put(".dodd/lessons/queue.json", { version: 1, seen: {}, recurrences: {}, escalations: {}, memoryBaseline: null, items: [
    candidate("c-mine", log("general", "mine"), "2026-01-03T01:00:00.000Z"),
    candidate("c-both", log("general", "both"), "2026-01-03T02:00:00.000Z"),
    candidate("c-inside", log(ALPHA, "inside"), "2026-01-03T03:00:00.000Z"),
  ] });
  put(".dodd/proposals/queue.json", { version: 1, seen: {}, items: [] });
  // A project and nothing else: a check that waits for approval.
  put(".claude/skills/one/SKILL.md", "---\nname: one\ndescription: Use it.\n---\n\nText.\n");
  const activation = await import("@dodd/activation");
  const { activationsFile } = await import("@dodd/lessons");
  activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])) });
  activation.observeCheck(workspace, { key: "check:BB/main", commands: [{ label: "verify", command: "pnpm test" }] });
  const rel = (file: string) => path.relative(workspace, file).replaceAll("\\", "/");
  const APPROVED_LESSONS = rel(activationsFile(workspace)), APPROVED_SKILLS = rel(activation.stateFile(workspace));

  // One task on two steps, in two roadmaps. In the third, one step id in two streams.
  const roadmap = (slug: string, items: object[]) => put(`content/roadmaps/${slug}/roadmap.json`, { title: slug, phases: [{ id: "1", title: "One", items }] });
  roadmap("first", [{ id: "a", title: "A", status: "doing", task: asking.id }, { id: "b", title: "B", status: "todo", task: worked.id }]);
  roadmap("second", [{ id: "z", title: "Z", status: "todo", task: asking.key }, { title: "No id", status: "todo", task: asking.id }]);
  put("content/roadmaps/third/roadmap.json", { title: "third" });
  for (const [stream, task] of [["one", asking.id], ["two", worked.id]]) {
    put(`content/roadmaps/third/streams/${stream}.json`, { phases: [{ id: "1", title: "One", items: [{ id: "s1", title: stream, status: "todo", task }] }] });
  }

  const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
  const agent = (n: number, more: object = {}) => {
    const session = `agent-${String(n).padStart(4, "0")}`;
    put(`.dodd/presence/${session}.json`, { session, harness: "claude-code", lastSeen: minutes(1), lastEvent: "tool", branch: "main", ...more });
    return session;
  };
  const leave = (...sessions: string[]) => { for (const s of sessions) fs.rmSync(at(`.dodd/presence/${s}.json`), { force: true }); };
  const began = minutes(12);
  const parent = agent(1, { task: worked.id, branch: "feat/build", startedAt: began });
  agent(2, { task: worked.id, parent });
  agent(3, { task: worked.id, parent: agent(4, { task: worked.id, parent }) });
  const other = agent(5, { task: asking.id, parent, harness: "codex", startedAt: "some time ago" });
  const inRepo = agent(6, { repo: "example/atlas", branch: "feat/loose" });
  agent(7, { repo: "example/unknown" });
  const inOlder = agent(10, { repo: "Example/Beacon" });
  agent(8, { task: asking.id, lastEvent: "stop" });
  const gone = agent(9, { task: asking.id, lastSeen: minutes(60 * 30) });

  const { loadTies } = await import("../lib/data/ties");
  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { isCounted, waitingOf } = await import("../lib/review-queue");
  const { buildTies, filterTies } = await import("../lib/ties");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const { GET } = await import("../app/api/ties/route");
  const fresh = async () => { closeContentWatchers(); return loadTies(); };
  type Answer = Awaited<ReturnType<typeof loadTies>>;

  const ties = await fresh();
  const Q = `question:${question.id}`;
  const places = (wanted: string, from: Answer = ties) => (["projects", "missions", "steps"] as const).flatMap((map) =>
    Object.entries(from[map]).flatMap(([key, tie]) => tie.waiting.filter((w) => w.id === wanted).map(() => `${map}/${key}`))).sort();
  const sessions = (list: { session: string }[] = []) => list.map((a) => a.session).sort();
  const noPath = (answer: Answer) => assert.ok(!JSON.stringify(answer).includes(path.basename(workspace)), JSON.stringify(answer));

  await check("a question of a task with a mission and steps is at each place once", () => {
    assert.deepEqual(ties.unread, []);
    assert.equal(ties.partial, false);
    assert.deepEqual(places(Q), [`missions/${ALPHA}`, "projects/AA", "steps/first/main:a", "steps/second/main:z", "steps/third/one:s1"]);
    assert.deepEqual(ties.steps["first/main:a"].waiting, [{ id: Q, kind: "question", title: "Use the new port?", href: `/review?item=question%3A${question.id}`, since: new Date(question.created).toISOString(), askedBy: { label: asking.key!, task: true } }]);
  });
  await check("a step id that two streams use is two steps", () => {
    assert.deepEqual(Object.keys(ties.steps).filter((key) => key.startsWith("third/")).sort(), ["third/one:s1", "third/two:s1"]);
    assert.deepEqual(sessions(ties.steps["third/two:s1"].working), [parent]);
    assert.deepEqual(sessions(ties.steps["third/one:s1"].working), [other]);
  });
  await check("a project only, and nothing: no other place, and nothing is called unread", () => {
    assert.deepEqual(places("activation:check:BB/main"), ["projects/BB"]);
    assert.deepEqual(places(`question:${loose.id}`), []);
  });
  await check("a session's finding goes to the mission of the tasks that name it and to the one whose folder holds it, and to no step", () => {
    assert.deepEqual(places("candidate:c-mine"), [`missions/${ALPHA}`], "nothing says that the step of its task waits for it");
    assert.deepEqual(places("candidate:c-both"), [], "tasks of two missions name that session");
    assert.deepEqual(places("candidate:c-inside"), [`missions/${ALPHA}`]);
  });
  await check("a question of a session that is logged in two missions is at both", async () => {
    logged(ALPHA, "twice", TWICE);
    logged(BETA, "twice-again", TWICE);
    const asked = tasks.askDecision(stateDir, { question: "Both?", options: ["Yes", "No"], asked_by: { kind: "session", ref: TWICE } });
    try {
      assert.deepEqual(places(`question:${asked.id}`, await fresh()), [`missions/${ALPHA}`, `missions/${BETA}`]);
    } finally {
      fs.rmSync(at(`.dodd/decisions/${asked.id}.json`));
      for (const file of [log(ALPHA, "twice"), log(BETA, "twice-again")]) fs.rmSync(path.dirname(at(`content/${file}`)), { recursive: true });
    }
  });
  await check("a project's count is the Review list filtered by that project", async () => {
    const queue = await loadReviewQueue();
    for (const key of ["AA", "BB"]) {
      assert.deepEqual(ties.projects[key].waiting.map((w) => w.id), queue.items.filter((i) => i.project === key && isCounted(i)).map((i) => i.id), key);
    }
    assert.deepEqual(Object.keys(ties.projects).sort(), ["AA", "BB"]);
  });
  await check("an owner action of a roadmap is at its task's project, mission and steps, one without a task at the roadmap's project; the number stays that of the list", async () => {
    put("content/roadmaps/fourth/roadmap.json", { title: "Fourth", project: "BB", owner_actions: [{ title: "Sign it", task: worked.id }, { title: "Call them" }] });
    try {
      const now = await fresh(), queue = await loadReviewQueue();
      assert.deepEqual(places("owner:fourth:0", now), [`missions/${ALPHA}`, "projects/AA", "steps/first/main:b", "steps/third/two:s1"]);
      assert.deepEqual(places("owner:fourth:1", now), ["projects/BB"]);
      assert.deepEqual(now.projects.BB.waiting.at(-1), { id: "owner:fourth:1", kind: "owner", title: "Call them", href: "/roadmaps/fourth", since: null, askedBy: { label: "Fourth", task: false } });
      assert.equal(now.projects.AA.waiting.at(-1)!.href, `/tasks?task=${worked.id}`);
      for (const key of ["AA", "BB"]) assert.equal(now.projects[key].waiting.length, waitingOf(queue).filter((w) => w.project === key).length, key);
    } finally {
      fs.rmSync(at("content/roadmaps/fourth"), { recursive: true });
      closeContentWatchers();
    }
  });
  await check("agents: working only, one row for a parent and its children on a task, without a task by repository", () => {
    assert.deepEqual(sessions(ties.projects.AA.working), [parent, other, inRepo].sort());
    assert.deepEqual(sessions(ties.missions[ALPHA].working), [parent, other].sort());
    assert.deepEqual(sessions(ties.steps["first/main:b"].working), [parent]);
    assert.deepEqual(sessions(ties.steps["second/main:z"].working), [other]);
    assert.deepEqual(sessions(ties.projects.BB.working), [inOlder], "an older project file lists the repository");
    assert.ok(!sessions(ties.projects.AA.working).includes(gone));
    assert.deepEqual(ties.steps["first/main:b"].working[0], {
      session: parent, where: "claude-code", href: `/sessions?session=claude-code%3A${parent}`,
      task: { id: worked.id, key: worked.key, title: "Build it" }, branch: "feat/build", startedAt: began,
    });
    const rows = Object.fromEntries(ties.projects.AA.working.map((a) => [a.session, a]));
    assert.deepEqual([rows[other].where, rows[other].branch], ["codex", null]);
    assert.deepEqual([rows[inRepo].task, rows[inRepo].branch], [null, "feat/loose"]);
    assert.deepEqual([rows[other].startedAt, rows[inRepo].startedAt], [null, null], "a time that isn't one, and none");
    for (const text of ["started 3", "5", "/home/x/1", "2026-02-30T10:00:00.000Z", "2026-12-20", "2026-12-20T10:00:00", 5, {}]) {
      const { working } = buildTies({ items: [], ownerActions: [], foundIn: new Map(), tasks: [], projectKey: () => null, missions: new Set(), homes: new Map(), steps: new Map(), repos: new Map([["a/b", ["AA"]]]),
        presence: [{ session: "s", state: "working", lastSeen: began, repo: "a/b", startedAt: text }] as never, unread: [] }).projects.AA;
      assert.equal(working[0].startedAt, null, JSON.stringify(text));
    }
  });
  await check("the filtered answers are parts of the full one, from the function and the route", async () => {
    const ask = async (query: string) => {
      const response = await GET(new Request(`http://127.0.0.1:1/api/ties${query}`));
      assert.equal(response.headers.get("cache-control"), "no-store");
      return { status: response.status, body: await response.json() };
    };
    const full = await ask("");
    assert.deepEqual(full, { status: 200, body: JSON.parse(JSON.stringify(ties)) });
    const empty = { projects: {}, missions: {}, steps: {}, partial: false, unread: [] };
    assert.deepEqual((await ask("?project=AA")).body, { ...empty, projects: { AA: full.body.projects.AA } });
    assert.deepEqual((await ask(`?mission=${ALPHA}`)).body, { ...empty, missions: { [ALPHA]: full.body.missions[ALPHA] } });
    assert.deepEqual((await ask("?roadmap=first")).body, { ...empty, steps: { "first/main:a": full.body.steps["first/main:a"], "first/main:b": full.body.steps["first/main:b"] } });
    assert.deepEqual((await ask("?project=ZZ")).body, empty);
    assert.equal((await ask("?project=AA&mission=x")).status, 400);
    assert.deepEqual(filterTies(ties, {}), ties);
  });
  await check("no path of this PC is in the answer", () => noPath(ties));

  await check("a session that names a task is at that task, open or closed, by id or key, and never by its repository", async () => {
    const closed = store.create({ title: "Closed", project: "BB" });
    store.update(closed.id, { status: "done" });
    const byKey = agent(11, { task: closed.key, repo: "example/atlas" }), byId = agent(12, { task: closed.id, repo: "example/atlas" });
    const toNothing = agent(13, { task: "BB-999", repo: "example/atlas" });
    try {
      const now = await fresh();
      assert.deepEqual(sessions(now.projects.BB.working), [inOlder, byKey, byId].sort());
      assert.deepEqual(sessions(now.projects.AA.working), [parent, other, inRepo].sort());
      assert.equal(now.projects.BB.working.find((a) => a.session === byKey)?.task?.id, closed.id);
      assert.ok(!JSON.stringify(now).includes(toNothing));
    } finally {
      leave(byKey, byId, toNothing);
    }
  });
  await check("two sessions that name each other as parent are both shown, and a child of theirs isn't", async () => {
    const a = agent(15, { task: asking.id, parent: "agent-0016" }), b = agent(16, { task: asking.id, parent: a });
    const child = agent(17, { task: asking.id, parent: a });
    try {
      assert.deepEqual(sessions((await fresh()).steps["second/main:z"].working), [other, a, b].sort());
    } finally {
      leave(a, b, child);
    }
  });
  await check("a task made while the waiting items are read is known to the agent that names it", async () => {
    closeContentWatchers();
    const pending = loadTies();
    const made = store.create({ title: "Just made", project: "BB" });
    const its = agent(18, { task: made.id });
    try {
      assert.ok(sessions((await pending).projects.BB.working).includes(its));
    } finally {
      leave(its);
    }
  });
  await check("a remote written as an address, or with .git, is the repository the agent is in", async () => {
    put("content/projects/urls/project.yaml", "project: BB\nrepos:\n  - {name: a, remote: 'https://github.com/ex/url.git'}\n  - {name: b, remote: 'git@github.com:ex/ssh'}\n  - {name: c, remote: ex/plain.git}\n");
    const older = [agent(19, { repo: "ex/url" }), agent(20, { repo: "ex/ssh" }), agent(21, { repo: "ex/plain" })];
    const newer = agent(22, { repo: "example/tools" });
    try {
      const now = await fresh();
      assert.deepEqual(sessions(now.projects.BB.working), [inOlder, ...older].sort());
      assert.ok(sessions(now.projects.AA.working).includes(newer), "a newer project file");
      assert.deepEqual(now.unread, []);
    } finally {
      leave(...older, newer);
      fs.rmSync(at("content/projects/urls"), { recursive: true });
    }
  });
  await check("a task that names no mission is of the one its project is about, one that names another is not", async () => {
    const settings = "content/tasks/settings.yaml", before = fs.readFileSync(at(settings), "utf8");
    fs.writeFileSync(at(settings), before.replace("name: Beacon}", `name: Beacon, link: missions/${BETA}}`));
    const [plain, named] = [[], [`[[${ALPHA}]]`]].map((links) => store.create({ title: "Of the project", project: "BB", links }));
    const asked = [plain, named].map((t) => tasks.askDecision(stateDir, { question: `Which way for ${t.id}?`, options: ["Yes", "No"], asked_by: { kind: "task", ref: t.id } }, { resolveTask: tasks.taskResolver(store) }));
    try {
      const now = await fresh();
      assert.deepEqual(asked.map((q) => places(`question:${q.id}`, now)), [[`missions/${BETA}`, "projects/BB"], [`missions/${ALPHA}`, "projects/BB"]]);
    } finally {
      fs.writeFileSync(at(settings), before);
      for (const q of asked) fs.rmSync(at(`.dodd/decisions/${q.id}.json`));
      for (const t of [plain, named]) fs.rmSync(at(`content/${store.get(t.id)!.path}`));
    }
  });
  await check("a link in the roadmaps folder is no roadmap, and a dangling one costs no other its steps", async () => {
    put("elsewhere/roadmap.json", { title: "linked", phases: [{ id: "1", title: "One", items: [{ id: "l", title: "L", status: "todo", task: asking.id }] }] });
    const linked = at("content/roadmaps/linked"), dangling = at("content/roadmaps/dangling");
    fs.symlinkSync(at("elsewhere"), linked, "junction");
    fs.symlinkSync(at("nowhere"), dangling, "junction");
    try {
      const now = await fresh();
      assert.deepEqual(now.unread, []);
      assert.ok(now.steps["first/main:a"]);
      assert.deepEqual(Object.keys(now.steps).filter((key) => key.startsWith("linked/")), []);
    } finally {
      fs.rmSync(linked, { force: true });
      fs.rmSync(dangling, { force: true });
    }
  });

  const then = new Date(Date.now() - 60_000);
  /** The same old date everywhere: a rewritten file looks unchanged, and a read may keep what it read. */
  const quiet = (dir = workspace) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) quiet(path.join(dir, e.name));
      else fs.utimesSync(path.join(dir, e.name), then, then);
    }
    fs.utimesSync(dir, then, then);
  };

  await check("a read without a change reads no store again; a changed file is read, and who works always", async () => {
    const rewrite = (file: string, from: string, to: string) => fs.writeFileSync(at(file), fs.readFileSync(at(file), "utf8").replace(from, to));
    const decision = `.dodd/decisions/${question.id}.json`, stream = "content/roadmaps/first/roadmap.json";
    const titles = (now: Answer) => now.projects.AA.waiting.map((w) => w.title);
    // Twice: the first read may write the lesson reader's index.
    quiet();
    await loadTies();
    quiet();
    await loadTies();
    rewrite(decision, "Use the new port?", "Use the old port?");
    rewrite(stream, '"b"', '"c"');
    quiet();
    const late = agent(14, { task: asking.id });
    const same = await loadTies();
    assert.deepEqual([titles(same), Object.keys(same.steps).includes("first/main:b")], [["Use the new port?"], true], "kept");
    assert.ok(sessions(same.projects.AA.working).includes(late), "a new agent shows at once");
    leave(late);
    fs.utimesSync(at(decision), new Date(), new Date());
    fs.utimesSync(at(stream), new Date(), new Date());
    const next = await loadTies();
    assert.deepEqual([titles(next), Object.keys(next.steps).includes("first/main:c")], [["Use the old port?"], true]);
    assert.ok(!sessions(next.projects.AA.working).includes(late));
    rewrite(decision, "Use the old port?", "Use the new port?");
    rewrite(stream, '"c"', '"b"');
  });

  await check("a roadmap whose streams folder is a link shows a change made behind the link", async () => {
    const folder = at("content/roadmaps/behind"), file = "elsewhere-streams/one.json";
    const stream = (id: string) => ({ title: "One", phases: [{ id: "1", title: "One", items: [{ id, title: "L", status: "todo", task: asking.id }] }] });
    put(file, stream("before"));
    fs.mkdirSync(folder);
    fs.symlinkSync(at("elsewhere-streams"), path.join(folder, "streams"), "junction");
    // A circle: the reader takes no such folder, and the look at the dates must end.
    fs.symlinkSync(folder, path.join(folder, "round"), "junction");
    const steps = async () => Object.keys((await loadTies()).steps).filter((key) => key.startsWith("behind/"));
    try {
      quiet();
      await steps();
      assert.deepEqual(await steps(), ["behind/one:before"]);
      fs.writeFileSync(at(file), JSON.stringify(stream("after")));
      assert.deepEqual(await steps(), ["behind/one:after"]);
    } finally {
      fs.rmSync(folder, { recursive: true });
      fs.rmSync(at("elsewhere-streams"), { recursive: true });
    }
  });

  // ---- each source missing: that is empty, not unread. Back with an old date, it shows again.
  for (const file of ["content/tasks", "content/tasks/settings.yaml", "content/missions", "content/roadmaps", "content/projects",
    ".dodd/presence", ".dodd/decisions", ".dodd/lessons/queue.json", ".dodd/proposals/queue.json", APPROVED_SKILLS]) {
    await check(`missing: ${file}`, async () => {
      closeContentWatchers();
      fs.renameSync(at(file), at(`${file}.away`));
      try {
        const now = await fresh();
        assert.deepEqual(now.unread, []);
        noPath(now);
      } finally {
        closeContentWatchers();
        fs.rmSync(at(file), { recursive: true, force: true });
        fs.renameSync(at(`${file}.away`), at(file));
      }
      quiet();
      const back = await fresh();
      assert.deepEqual([back.unread, places(Q, back)], [[], places(Q)]);
    });
  }

  // ---- each source damaged in turn: it is named, the rest stays, and once repaired the next read is whole
  const broken = async (name: string, file: string, content: string | null, source: string, stays: (now: Answer) => void) => {
    await check(`damaged: ${name}`, async () => {
      closeContentWatchers();
      const full = at(file), was = fs.existsSync(full) && fs.statSync(full).isFile() ? fs.readFileSync(full) : null;
      const mode = was ? fs.statSync(full).mode : undefined; // a store may refuse its file with other rights
      const moved = `${full}.was`, folder = fs.existsSync(full) && fs.statSync(full).isDirectory();
      if (folder) fs.renameSync(full, moved);
      put(file, content ?? "not a folder");
      try {
        const now = await fresh();
        assert.ok(now.unread.some((u) => u.source === source), JSON.stringify(now.unread));
        assert.equal(now.partial, true);
        noPath(now);
        stays(now);
      } finally {
        closeContentWatchers();
        fs.rmSync(full, { recursive: true, force: true });
        if (folder) fs.renameSync(moved, full);
        else if (was) fs.writeFileSync(full, was, { mode });
      }
      quiet();
      assert.deepEqual((await fresh()).unread, []);
    });
  };
  const questionStays = (now: Answer) => assert.ok(now.projects.AA.waiting.some((w) => w.id === Q));
  await broken("a task file", "content/tasks/T-0099-bad.md", "---\n: [\n", "tasks", questionStays);
  await broken("the task settings", "content/tasks/settings.yaml", "projects: [\n", "tasks", (now) => assert.ok(places(Q, now).includes(`missions/${ALPHA}`)));
  await broken("a question", `.dodd/decisions/${loose.id}.json`, "{", "question", questionStays);
  await broken("the candidates", ".dodd/lessons/queue.json", "{", "candidate", questionStays);
  await broken("the ideas", ".dodd/proposals/queue.json", "{", "proposal", questionStays);
  await broken("the record of approved lessons", APPROVED_LESSONS, "{", "lesson", questionStays);
  await broken("the record of approved skills and checks", APPROVED_SKILLS, "{", "activation", questionStays);
  await broken("a roadmap", "content/roadmaps/second/roadmap.json", "{", "roadmap", (now) => assert.ok(now.steps["first/main:a"]));
  await broken("a stream of a roadmap", "content/roadmaps/third/streams/two.json", "{", "roadmap", (now) => assert.ok(now.steps["third/one:s1"] && !now.steps["third/two:s1"]));
  await broken("the roadmaps' folder", "content/roadmaps", null, "roadmap", questionStays);
  await broken("the missions", "content/missions", null, "mission", (now) => assert.ok(now.projects.AA.working.length));
  const three = (now: Answer) => assert.equal(now.projects.AA.working.length, 3);
  for (const [name, text] of [
    ["a project's file", "version: 1\nkey: [\n"],
    ["a newer project file with an address as remote", "version: 1\nkey: CC\nname: C\nrepos:\n  - {id: a, remote: 'https://github.com/ex/url'}\n"],
    ["an older one whose project is a number", "project: 7\nrepos: []\n"],
    ["an older one whose project is a list", "project: [BB]\nrepos:\n  - {name: a, remote: ex/map}\n"],
    ["an older one whose repositories are no list", "project: BB\nrepos: {remote: ex/map}\n"],
    ["an older one with a repository that is a text", "project: BB\nrepos:\n  - ex/map\n"],
    ["an older one with a remote that is a number", "project: BB\nrepos:\n  - {name: a, remote: 7}\n"],
  ]) await broken(name, "content/projects/bad/project.yaml", text, "project", three);
  await broken("one agent's record", ".dodd/presence/agent-bad0.json", "{", "presence", three);
  await broken("an agent's record whose task is a number", ".dodd/presence/agent-bad0.json", JSON.stringify({ session: "agent-bad0", lastSeen: minutes(1), lastEvent: "tool", task: 7 }), "presence", three);
  await broken("the agents' folder", ".dodd/presence", null, "presence", questionStays);

  // ---- not allowed: the calls on a path fail as they do without the right to it
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1])).href;
  const faultLog = `${workspace}-faults.log`;
  const notAllowed = (faults: { op: string; match: string; times?: number }[]) => {
    closeContentWatchers();
    quiet();
    fs.rmSync(faultLog, { force: true });
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]], {
      encoding: "utf8",
      env: { ...process.env, TIES_ASK: "1", DODD_FAULT_LOG: faultLog, DODD_FAULTS: JSON.stringify(faults.map((f) => ({ code: "EACCES", times: 10_000, ...f }))) },
    });
    assert.equal(run.status, 0, run.stderr);
    const [one, two, calls] = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as [Answer, Answer, number];
    [one, two].forEach(noPath);
    return [one, two, calls] as const;
  };
  const sources = (answer: Answer) => [...new Set(answer.unread.map((u) => u.source))].sort();
  const reasons = (answer: Answer) => answer.unread.map((u) => u.reason);

  await check("not allowed: a file of each source, and a roadmap that was refused once is read again", () => {
    const taskFile = fs.readdirSync(at("content/tasks")).find((name) => name.startsWith(first.id))!;
    const read = (file: string, times?: number) => ({ op: "readFileSync", match: at(file), ...(times ? { times } : {}) });
    const [now, again] = notAllowed([
      read("content/roadmaps/third/streams/two.json", 2), // for its owner actions, and for its steps
      read(`content/tasks/${taskFile}`), read("content/tasks/settings.yaml"),
      read("content/projects/atlas/project.yaml"), read(".dodd/presence/agent-0005.json"),
      read(`.dodd/decisions/${loose.id}.json`), read(".dodd/lessons/queue.json"), read(".dodd/proposals/queue.json"),
      { op: "statSync", match: at(APPROVED_LESSONS) }, { op: "lstatSync", match: at(APPROVED_SKILLS) },
    ]);
    assert.deepEqual(sources(now), ["activation", "candidate", "lesson", "presence", "project", "proposal", "question", "roadmap", "tasks"], JSON.stringify(now.unread));
    assert.ok(reasons(now).includes("1 task file can't be read."));
    assert.ok(reasons(now).includes("The task settings can't be read."));
    assert.ok(!now.steps["third/two:s1"]);
    assert.ok(places(Q, now).includes("steps/first/main:a"), "the rest stays");
    assert.ok(!sources(again).includes("roadmap") && again.steps["third/two:s1"], "read again, though no file looks changed");
  });
  await check("not allowed: folders that can't be entered", () => {
    const inside = (folder: string) => ["statSync", "lstatSync", "readFileSync"].map((op) => ({ op, match: at(folder) + path.sep }));
    const [now] = notAllowed([
      ...inside("content/roadmaps/second"), ...inside(`content/missions/${BETA}`), ...inside("content/projects/atlas"),
      ...inside(".dodd/presence"), ...inside(".dodd/decisions"), ...inside(".dodd/lessons"), ...inside(".dodd/proposals"), ...inside(".dodd/activation"),
    ]);
    assert.ok(reasons(now).includes("The roadmap second can't be read in full."), JSON.stringify(now.unread));
    assert.ok(reasons(now).includes(`The mission ${BETA} can't be read.`), JSON.stringify(now.unread));
    for (const source of ["project", "presence", "question", "candidate", "proposal", "lesson", "activation"]) assert.ok(sources(now).includes(source), `${source}: ${JSON.stringify(now.unread)}`);
    assert.ok(!reasons(now).some((r) => r.includes("first") || r.includes(ALPHA)), "only the folders that are shut are named");
  });
  await check("not allowed: folders that can't be listed", () => {
    const [now] = notAllowed(["content/tasks", "content/missions", "content/roadmaps", "content/projects", ".dodd/presence", ".dodd/decisions"]
      .map((folder) => ({ op: "readdirSync", match: at(folder) })));
    for (const source of ["tasks", "mission", "roadmap", "project", "presence", "question"]) assert.ok(sources(now).includes(source), `${source}: ${JSON.stringify(now.unread)}`);
  });
  /** Refused for the whole first answer, and allowed again before the second, with no file changed. */
  const once = (fault: { op: string; match: string }) => {
    const [, , calls] = notAllowed([fault]);
    assert.ok(calls > 0, "the fault fired");
    return notAllowed([{ ...fault, times: calls }]);
  };
  await check("not allowed once: the question of that task is back at each of its places at the next read", () => {
    const file = fs.readdirSync(at("content/tasks")).find((name) => name.startsWith(asking.id))!;
    const [now, again] = once({ op: "readFileSync", match: at(`content/tasks/${file}`) });
    assert.ok(reasons(now).includes("1 task file can't be read.") && places(Q, now).length < places(Q).length, JSON.stringify(places(Q, now)));
    assert.deepEqual([again.unread, places(Q, again)], [[], places(Q)]);
  });
  await check("not allowed once: the settings are named, and a question is back at the project only they know at the next read", () => {
    const task = store.create({ title: "Only in the settings", project: "BB" });
    const asked = tasks.askDecision(stateDir, { question: "Still BB?", options: ["Yes", "No"], asked_by: { kind: "task", ref: task.id } }, { resolveTask: tasks.taskResolver(store) }), S = `question:${asked.id}`;
    try {
      const [now, again] = once({ op: "readFileSync", match: at("content/tasks/settings.yaml") });
      assert.ok(reasons(now).includes("The task settings can't be read."), JSON.stringify(now.unread));
      assert.deepEqual([places(S, now), again.unread, places(S, again)], [[], [], ["projects/BB"]]);
    } finally {
      fs.rmSync(at(`.dodd/decisions/${asked.id}.json`));
      fs.rmSync(at(`content/${task.path}`));
    }
  });
  await check("not allowed once: a mission's sessions are named, and what they ask is back at the next read", () => {
    logged(ALPHA, "twice", TWICE);
    const asked = tasks.askDecision(stateDir, { question: "Shut?", options: ["Yes", "No"], asked_by: { kind: "session", ref: TWICE } }), S = `question:${asked.id}`;
    const named = [{ source: "mission", reason: `The sessions of the mission ${ALPHA} can't be read.` }];
    try {
      for (const fault of [{ op: "readdirSync", match: at(`content/missions/${ALPHA}/sessions`) }, { op: "lstatSync", match: at(`content/missions/${ALPHA}/sessions`) + path.sep }]) {
        const shut = fault.op === "readdirSync" ? [fault] : ["lstatSync", "statSync"].map((op) => ({ ...fault, op }));
        const [now] = notAllowed(shut);
        assert.deepEqual([now.unread, places(S, now)], [named, []], fault.op);
      }
      const [, again] = once({ op: "readdirSync", match: at(`content/missions/${ALPHA}/sessions`) });
      assert.deepEqual([again.unread, places(S, again)], [[], [`missions/${ALPHA}`]]);
    } finally {
      fs.rmSync(at(`.dodd/decisions/${asked.id}.json`));
      fs.rmSync(path.dirname(at(`content/${log(ALPHA, "twice")}`)), { recursive: true });
    }
  });
  fs.rmSync(faultLog, { force: true });
  await check("whole again", async () => assert.deepEqual((await fresh()).unread, []));

  console.log(`ties: ${passed} checks passed${failed ? `, ${failed} FAILED` : ""}`);
}

if (CHILD) {
  ask().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
} else {
  main()
    .catch((err) => { console.error(err); process.exitCode = 1; })
    .finally(async () => {
      const { closeContentWatchers } = await import("../lib/content-watch");
      closeContentWatchers();
      (await import("../lib/jobs")).getJobsService().close();
      fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
}
