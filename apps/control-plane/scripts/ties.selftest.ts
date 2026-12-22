// @selftest react-server
// The ties on a made-up workspace (lib/ties.ts, lib/data/ties.ts, GET /api/ties): what waits and which agents work,
// per project, mission and roadmap step, and every source broken in turn. Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/ties.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-ties-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

const ALPHA = "2026-01-01-alpha", BETA = "2026-01-02-beta";
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const MINE = id(1), BOTH = id(2), IN_ALPHA = id(3);
const log = (mission: string, slug: string) => `missions/${mission}/sessions/2026-01-03-${slug}/summary.md`;

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  for (const m of [ALPHA, BETA]) put(`content/missions/${m}/README.md`, `---\nstatus: active\n---\n\n# ${m}\n`);
  put("content/projects/atlas/project.yaml", "version: 1\nkey: AA\nname: Atlas\nrepos:\n  - {id: core, remote: Example/Atlas}\n");
  // Older Worktrees profiles name their project by `project`; nothing checks what else they hold.
  put("content/projects/beacon/project.yaml", "project: BB\nrepos:\n  - {name: app, remote: Example/Beacon}\n  - {name: old, remote: 7}\n  - null\n");
  put("content/projects/other/project.yaml", "project: NOBODY\nrepos:\n  - {name: app, remote: example/unknown}\n");
  put("content/projects/odd/project.yaml", "project: AA\nrepos: none\n");
  for (const [mission, slug, session] of [["general", "mine", MINE], ["general", "both", BOTH], [ALPHA, "inside", IN_ALPHA]]) {
    put(`content/${log(mission, slug)}`, `---\nsession_id: ${session}\nharness: claude-code\nstatus: completed\n---\n\n# The ${slug} session\n`);
  }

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
  // A project and nothing else: a check that waits for approval.
  put(".claude/skills/one/SKILL.md", "---\nname: one\ndescription: Use it.\n---\n\nText.\n");
  const activation = await import("@dodd/activation");
  activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])) });
  activation.observeCheck(workspace, { key: "check:BB/main", commands: [{ label: "verify", command: "pnpm test" }] });

  // One task on two steps, in two streams of two roadmaps.
  const roadmap = (slug: string, items: object[]) => put(`content/roadmaps/${slug}/roadmap.json`, { title: slug, phases: [{ id: "1", title: "One", items }] });
  roadmap("first", [{ id: "a", title: "A", status: "doing", task: asking.id }, { id: "b", title: "B", status: "todo", task: worked.id }]);
  roadmap("second", [{ id: "z", title: "Z", status: "todo", task: asking.key }, { title: "No id", status: "todo", task: asking.id }]);

  const minutes = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
  const agent = (n: number, more: object = {}) => {
    const session = `agent-${String(n).padStart(4, "0")}`;
    put(`.dodd/presence/${session}.json`, { session, harness: "claude-code", lastSeen: minutes(1), lastEvent: "tool", branch: "main", ...more });
    return session;
  };
  const parent = agent(1, { task: worked.id, branch: "feat/build" });
  agent(2, { task: worked.id, parent });
  agent(3, { task: worked.id, parent: agent(4, { task: worked.id, parent }) });
  const other = agent(5, { task: asking.id, parent, harness: "codex" });
  const inRepo = agent(6, { repo: "example/atlas", branch: "feat/loose" });
  agent(7, { repo: "example/unknown" });
  const inOlder = agent(10, { repo: "Example/Beacon" });
  agent(8, { task: asking.id, lastEvent: "stop" });
  const gone = agent(9, { task: asking.id, lastSeen: minutes(60 * 30) });

  const { loadTies } = await import("../lib/data/ties");
  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { filterTies } = await import("../lib/ties");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const { GET } = await import("../app/api/ties/route");
  const fresh = async () => { closeContentWatchers(); return loadTies(); };

  const ties = await fresh();
  const Q = `question:${question.id}`;
  const places = (wanted: string) => (["projects", "missions", "steps"] as const).flatMap((map) =>
    Object.entries(ties[map]).flatMap(([key, tie]) => tie.waiting.filter((w) => w.id === wanted).map(() => `${map}/${key}`))).sort();
  const sessions = (list: { session: string }[] = []) => list.map((a) => a.session).sort();

  await check("a question of a task with a mission and steps is at each place once", () => {
    assert.deepEqual(ties.unread, []);
    assert.equal(ties.partial, false);
    assert.deepEqual(places(Q), [`missions/${ALPHA}`, "projects/AA", "steps/first/a", "steps/second/z"]);
    assert.deepEqual(ties.steps["first/a"].waiting, [{ id: Q, kind: "question", title: "Use the new port?", href: `/review?item=question%3A${question.id}` }]);
  });
  await check("a project only, and nothing: no other place, and nothing is called unread", () => {
    assert.deepEqual(places("activation:check:BB/main"), ["projects/BB"]);
    assert.deepEqual(places(`question:${loose.id}`), []);
  });
  await check("a session's finding goes to the tasks that name it, and to the mission whose folder holds it", () => {
    assert.deepEqual(places("candidate:c-mine"), [`missions/${ALPHA}`, "steps/first/b"]);
    assert.deepEqual(places("candidate:c-both"), [], "tasks of two missions name that session");
    assert.deepEqual(places("candidate:c-inside"), [`missions/${ALPHA}`]);
    assert.ok(first.id);
  });
  await check("a project's count is the Review list filtered by that project", async () => {
    const queue = await loadReviewQueue();
    for (const key of ["AA", "BB"]) {
      assert.deepEqual(ties.projects[key].waiting.map((w) => w.id), queue.items.filter((i) => i.project === key && i.decidable).map((i) => i.id), key);
    }
    assert.deepEqual(Object.keys(ties.projects).sort(), ["AA", "BB"]);
  });
  await check("agents: working only, one row for a parent and its children on a task, without a task by repository", () => {
    assert.deepEqual(sessions(ties.projects.AA.working), [parent, other, inRepo].sort());
    assert.deepEqual(sessions(ties.missions[ALPHA].working), [parent, other].sort());
    assert.deepEqual(sessions(ties.steps["first/b"].working), [parent]);
    assert.deepEqual(sessions(ties.steps["second/z"].working), [other]);
    assert.deepEqual(sessions(ties.projects.BB.working), [inOlder], "an older project file lists the repository");
    assert.ok(!sessions(ties.projects.AA.working).includes(gone));
    assert.deepEqual(ties.steps["first/b"].working[0], {
      session: parent, where: "claude-code", href: `/sessions?session=claude-code%3A${parent}`,
      task: { id: worked.id, key: worked.key, title: "Build it" }, branch: "feat/build",
    });
    const rows = Object.fromEntries(ties.projects.AA.working.map((a) => [a.session, a]));
    assert.deepEqual([rows[other].where, rows[other].branch], ["codex", null]);
    assert.deepEqual([rows[inRepo].task, rows[inRepo].branch], [null, "feat/loose"]);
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
    assert.deepEqual((await ask("?roadmap=first")).body, { ...empty, steps: { "first/a": full.body.steps["first/a"], "first/b": full.body.steps["first/b"] } });
    assert.deepEqual((await ask("?project=ZZ")).body, empty);
    assert.equal((await ask("?project=AA&mission=x")).status, 400);
    assert.deepEqual(filterTies(ties, {}), ties);
  });
  await check("no path of this PC is in the answer", () => {
    const text = JSON.stringify(ties);
    assert.ok(!text.includes(path.basename(workspace)), text);
  });

  await check("a read without a change reads no store again; a changed file is read, and who works always", async () => {
    const then = new Date(Date.now() - 60_000);
    /** The same old date everywhere, so a rewritten file looks unchanged. */
    const quiet = (dir = workspace) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) quiet(path.join(dir, e.name));
        else fs.utimesSync(path.join(dir, e.name), then, then);
      }
      fs.utimesSync(dir, then, then);
    };
    const rewrite = (rel: string, from: string, to: string) => fs.writeFileSync(at(rel), fs.readFileSync(at(rel), "utf8").replace(from, to));
    const decision = `.dodd/decisions/${question.id}.json`, stream = "content/roadmaps/first/roadmap.json";
    const titles = (now: typeof ties) => now.projects.AA.waiting.map((w) => w.title);
    // Twice: the first read may write the lesson reader's index.
    quiet();
    await loadTies();
    quiet();
    await loadTies();
    rewrite(decision, "Use the new port?", "Use the old port?");
    rewrite(stream, '"b"', '"c"');
    quiet();
    const late = agent(10, { task: asking.id });
    const same = await loadTies();
    assert.deepEqual([titles(same), Object.keys(same.steps).includes("first/b")], [["Use the new port?"], true], "kept");
    assert.ok(sessions(same.projects.AA.working).includes(late), "a new agent shows at once");
    fs.rmSync(at(`.dodd/presence/${late}.json`));
    fs.utimesSync(at(decision), new Date(), new Date());
    fs.utimesSync(at(stream), new Date(), new Date());
    const next = await loadTies();
    assert.deepEqual([titles(next), Object.keys(next.steps).includes("first/c")], [["Use the old port?"], true]);
    assert.ok(!sessions(next.projects.AA.working).includes(late));
    rewrite(decision, "Use the old port?", "Use the new port?");
    rewrite(stream, '"c"', '"b"');
  });

  // ---- each source broken in turn: it is named, and the rest stays
  const broken = async (name: string, rel: string, content: string | null, source: string, stays: (now: Awaited<ReturnType<typeof loadTies>>) => void) => {
    await check(`broken: ${name}`, async () => {
      const file = at(rel), was = fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file) : null;
      const moved = `${file}.was`, folder = fs.existsSync(file) && fs.statSync(file).isDirectory();
      if (folder) fs.renameSync(file, moved);
      put(rel, content ?? "not a folder");
      try {
        const now = await fresh();
        assert.ok(now.unread.some((u) => u.source === source), JSON.stringify(now.unread));
        assert.equal(now.partial, true);
        assert.ok(!JSON.stringify(now.unread).includes(path.basename(workspace)));
        stays(now);
      } finally {
        fs.rmSync(file, { recursive: true, force: true });
        if (folder) fs.renameSync(moved, file);
        else if (was) fs.writeFileSync(file, was);
      }
    });
  };
  const questionStays = (now: typeof ties) => assert.ok(now.projects.AA.waiting.some((w) => w.id === Q));
  await broken("a task file", "content/tasks/T-0099-bad.md", "---\n: [\n", "tasks", questionStays);
  await broken("a question", `.dodd/decisions/${loose.id}.json`, "{", "question", questionStays);
  await broken("the candidates", ".dodd/lessons/queue.json", "{", "candidate", questionStays);
  await broken("the ideas", ".dodd/proposals/queue.json", "{", "proposal", questionStays);
  await broken("a roadmap", "content/roadmaps/second/roadmap.json", "{", "roadmap", (now) => assert.ok(now.steps["first/a"]));
  await broken("the missions", "content/missions", null, "mission", (now) => assert.ok(now.projects.AA.working.length));
  await broken("a project's file", "content/projects/bad/project.yaml", "version: 1\nkey: [\n", "project", (now) => assert.equal(now.projects.AA.working.length, 3));
  await broken("one agent's record", ".dodd/presence/agent-bad0.json", "{", "presence", (now) => assert.equal(now.projects.AA.working.length, 3));
  await broken("the agents' folder", ".dodd/presence", null, "presence", questionStays);
  await check("whole again", async () => assert.deepEqual((await fresh()).unread, []));

  console.log(`ties: ${passed} checks passed`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => {
    const { closeContentWatchers } = await import("../lib/content-watch");
    closeContentWatchers();
    (await import("../lib/jobs")).getJobsService().close();
    fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
