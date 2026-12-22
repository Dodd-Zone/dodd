// Self-test for the one list over the sessions of every agent: made-up homes of
// Claude Code and Codex with every kind of session, read through the readers,
// the index and GET /api/sessions/list as the dashboard does it, and one session
// by its address through GET /api/sessions?detail=. Run in apps/control-plane:
//   node --conditions=react-server --import tsx scripts/session-list.selftest.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import type { SessionList, SessionRow } from "@/lib/session-list";
import type { SessionDetail } from "@/lib/types";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-list-"));
const dir = (name: string) => {
  const p = path.join(tmp, name);
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const workspace = dir("ws");
const [claudeA, claudeB, codex] = ["claude-a", "claude-b", "codex"].map(dir);

const START = Date.parse("2026-12-10T08:00:00Z");
const at = (m: number) => new Date(START + m * 60_000).toISOString();
const lines = (rows: object[]) => rows.map((r) => JSON.stringify(r) + "\n").join("");
const claudeId = (n: number) => `c1aude00-0000-4000-8000-${String(n).padStart(12, "0")}`;
const codexId = (n: number) => `01a0aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;
const NOTE = '[T3 Code: the agent in T3 thread "0a1b" sent this message, not the user.]\n\n';

const ID = {
  mine: claudeId(1), inT3: claudeId(2), worker: claudeId(3), jobByRun: claudeId(4), jobByPrompt: claudeId(5), twice: claudeId(6),
  command: claudeId(7), emptyCommand: claudeId(8), away: claudeId(9), now: claudeId(10),
  codex: codexId(1), codexChild: codexId(2), codexGrandchild: codexId(3), guardian: codexId(4), orphan: codexId(5), codexT3: codexId(6),
};

interface Said { m: number; me?: string; agent?: string; record?: object }
/** A Claude Code session whose last message, and the time of its file, is the one of its last line. */
function claude(home: string, id: string, said: Said[], { entrypoint = "cli", end }: { entrypoint?: string; end?: number } = {}) {
  const file = path.join(home, "projects", "C--work", `${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const base = { sessionId: id, cwd: tmp, entrypoint };
  fs.writeFileSync(file, lines(said.map((s) => ({ ...base, timestamp: at(s.m), ...claudeLine(s) }))));
  const time = new Date(end ?? Date.parse(at(said[said.length - 1].m)));
  fs.utimesSync(file, time, time);
  return file;
}
const claudeLine = (s: Said) => (s.me !== undefined
  ? { type: "user", message: { role: "user", content: s.me } }
  : { type: "assistant", message: { role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", content: [{ type: "text", text: s.agent }], usage: { input_tokens: 10, output_tokens: 5 } }, ...s.record });

function subagent(parent: string, folder: string, name: string, said: Said[], meta: object | null) {
  const base = path.join(claudeA, "projects", "C--work", parent, "subagents", folder);
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, `${name}.jsonl`), lines(said.map((s) => ({ sessionId: parent, isSidechain: true, agentId: name.slice(6), cwd: tmp, timestamp: at(s.m), ...claudeLine(s) }))));
  if (meta) fs.writeFileSync(path.join(base, `${name}.meta.json`), JSON.stringify(meta));
}

function codexFile(id: string, meta: object, records: object[]) {
  const file = path.join(codex, "sessions", "2026", "12", "10", `rollout-2026-12-10T08-00-00-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines([{ type: "session_meta", timestamp: at(0), ordinal: 0, payload: { id, cwd: tmp, timestamp: at(0), originator: "codex-tui", source: "cli", ...meta } }, ...records]));
  return file;
}
const cx = (m: number, role: string, text: string, extra: object = {}) => ({ type: "response_item", timestamp: at(m), payload: { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] }, ...extra });
const ended = (m: number, extra: object = {}) => ({ type: "event_msg", timestamp: at(m), payload: { type: "task_complete", ...extra } });
const spawned = (parent: string, extra: object = {}) => ({ thread_source: "subagent", parent_thread_id: parent, source: { subagent: { thread_spawn: { parent_thread_id: parent, depth: 1, agent_nickname: "Ohm" } } }, ...extra });

function writeHomes() {
  claude(claudeA, ID.mine, [{ m: 0, me: "Where do the puffins of the northern cliff nest this year" }, { m: 5, agent: "On the ledge above the kittiwakes." }, { m: 60, me: "And the puffins of the south?" }]);
  subagent(ID.mine, "", "agent-aaa0000000000001", [{ m: 1, me: "Count the burrows on the ledge" }, { m: 3, agent: "Forty burrows." }], { description: "Count burrows", finished: true });
  subagent(ID.mine, path.join("workflows", "wf_1"), "agent-aaa0000000000002", [{ m: 2, me: "Measure the ledge in metres" }, { m: 4, agent: "API Error", record: { isApiErrorMessage: true } }], { finished: true });
  subagent(ID.mine, "", "agent-aaa0000000000003", [{ m: 6, me: "Listen for calls" }, { m: 7, agent: "Listening to the burrows." }], { description: "Listen with TOKEN=abcdef123456" });
  subagent(ID.mine, "model-calls", "agent-aaa0000000000004", [{ m: 6, me: "not an agent" }], null);
  claude(claudeA, ID.inT3, [{ m: 100, me: "Please draw the auk colony as a small map" }], { entrypoint: "t3-code" });
  claude(claudeA, ID.worker, [{ m: 100, me: `${NOTE}Please review the auk map for mistakes` }], { entrypoint: "t3-code" });
  claude(claudeA, ID.jobByRun, [{ m: 100, me: "Write the morning report about the auk colony please" }], { entrypoint: "sdk-cli" });
  claude(claudeA, ID.jobByPrompt, [{ m: 101, me: "Read the file C:\\ws\\.dodd\\jobs\\prompts\\tidy-nests.md and follow all instructions in it" }], { entrypoint: "sdk-cli" });
  claude(claudeA, ID.twice, [{ m: 50, me: "Why does the gannet feed stop at noon on sundays" }]);
  claude(claudeB, ID.twice, [{ m: 50, me: "Why does the gannet feed stop at noon on sundays" }]);
  claude(claudeA, ID.command, [{ m: 30, me: "<command-name>/survey</command-name>" }]);
  subagent(ID.command, "", "agent-bbb0000000000001", [{ m: 31, me: "Survey the skua territory" }], null);
  claude(claudeA, ID.emptyCommand, [{ m: 31, me: "<command-name>/clear</command-name>" }]);
  claude(claudeB, ID.away, [{ m: 40, me: "How many fulmars does the second home hold" }]);
  claude(claudeA, ID.now, [{ m: 0, me: "Is the razorbill camera still sending pictures" }], { end: Date.now() });

  codexFile(ID.codex, {}, [cx(20, "user", "Compare the puffins of both islands in a table"), cx(25, "assistant", "Both islands have puffins."), ended(25)]);
  // Starts with its parent's history, which is not its own.
  codexFile(ID.codexChild, spawned(ID.codex, { subagent_history_start_ordinal: 3 }), [cx(20, "user", "Compare the puffins of both islands in a table", { ordinal: 2 }), cx(21, "user", "Read the terns table", { ordinal: 3 }), cx(22, "assistant", "Read the terns.", { ordinal: 4 }), ended(22)]);
  codexFile(ID.codexGrandchild, spawned(ID.codexChild), [cx(22, "user", "Check one tern"), ended(23, { error: "stream closed" })]);
  codexFile(ID.guardian, { ...spawned(ID.codex), thread_source: "guardian_review" }, [cx(22, "user", "May this command run"), ended(23)]);
  codexFile(ID.orphan, spawned(codexId(99)), [cx(22, "user", "A child without its parent")]);
  codexFile(ID.codexT3, { originator: "T3 Code" }, [cx(10, "user", "Sort the shearwater notes by island")]);
}

async function main() {
  const variables = ["DODD_HOME", "DODD_SESSION_SOURCE", "CLAUDE_CONFIG_DIR", "CODEX_HOME"];
  const old = variables.map((v) => [v, process.env[v]] as const);
  Object.assign(process.env, { DODD_HOME: workspace, CLAUDE_CONFIG_DIR: claudeA, CODEX_HOME: codex });
  delete process.env.DODD_SESSION_SOURCE;
  try {
    writeHomes();
    const write = (rel: string, text: string) => {
      const file = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    write(".dodd/machine.yaml", `version: 1\nagentHomes:\n  claude:\n    extraHomes: [${JSON.stringify(claudeB)}]\n`);
    write("content/projects/birds/README.md", "# Birds\n");
    write("content/projects/birds/project.yaml", "version: 1\nkey: BIRDS\nname: Birds\n");
    write("content/missions/2026-12-10-cliff/README.md", "---\nstatus: active\nproject: CLIFF\n---\n# The cliff\n");
    write("content/missions/2026-12-10-cliff/sessions/2026-12-10-first/summary.md", `---\nsession_id: ${ID.inT3}\n---\n# Logged\n`);

    const { openTaskStore } = await import("@dodd/tasks");
    const task = openTaskStore({ contentDir: path.join(workspace, "content"), stateDir: path.join(workspace, ".dodd") }).create({ title: "Count the birds", project: "BIRDS", sessions: [ID.mine, ID.codex] });
    const { getJobsService } = await import("../lib/jobs");
    const store = getJobsService().store;
    store.finishRun(store.startRun({ jobName: "morning-report", trigger: "cron" }), { status: "success", sessionId: ID.jobByRun });

    const listRoute = await import("../app/api/sessions/list/route");
    const { GET } = await import("../app/api/sessions/route");
    const { forgetSessions, loadSessionList } = await import("../lib/data/session-list");
    const answer = async (query = "") => {
      const res = await listRoute.GET(new Request("http://localhost/api/sessions/list" + query));
      return { status: res.status, body: (await res.json()) as SessionList & { error?: string } };
    };
    const list = async (query = "") => {
      const { status, body } = await answer(query);
      assert.equal(status, 200, `${query}: ${body.error}`);
      return body;
    };
    const idsOf = (l: SessionList) => l.rows.map((r) => r.id);
    const ids = async (query: string) => idsOf(await list(query));
    /** Asks until the index holds everything. */
    const indexed = async () => {
      for (let i = 0; i < 200; i++) {
        const { search } = await list("?by=all&q=anything");
        if (search && !search.building && search.searched === search.of) return search;
        await new Promise((r) => setTimeout(r, 50));
      }
      return assert.fail("the index is complete at some point");
    };

    // The first question answers from the readers, without words to search yet, and starts the builder.
    const first = await list("?by=all&q=puffins");
    assert.ok(first.search && first.search.building && first.search.searched < first.search.of, JSON.stringify(first.search));
    assert.deepEqual([first.search.of, first.all, first.sources], [11, 11, []]);
    const done = await indexed();
    assert.deepEqual([done.searched, done.of, done.reason], [11, 11, null]);

    // Every kind once, newest first; equal times by id, descending.
    const everything = await list("?by=all");
    assert.equal(everything.search, null, "nothing was searched for");
    assert.deepEqual(idsOf(everything), [
      `claude-code:${ID.now}`, `job:${ID.jobByPrompt}`, `job:${ID.jobByRun}`, `t3:${ID.worker}`, `t3:${ID.inT3}`, `claude-code:${ID.mine}`,
      `claude-code:${ID.twice}`, `claude-code:${ID.away}`, `claude-code:${ID.command}`, `codex:${ID.codex}`, `t3:${ID.codexT3}`,
    ]);
    assert.deepEqual([everything.total, everything.all, everything.next], [11, 11, null]);
    const row = (id: string) => everything.rows.find((r) => r.id.endsWith(id)) as SessionRow;
    const { children, ...mine } = row(ID.mine);
    assert.deepEqual(mine, {
      id: `claude-code:${ID.mine}`, where: "claude-code", tool: "claude", title: "Where do the puffins of the northern cliff nest this year", startedBy: "me",
      startedAt: at(0), lastAt: at(60), live: false, activeMs: 5 * 60_000, project: "BIRDS", task: task.id, mission: null, parent: null, matches: null, excerpt: null,
    });
    const child = { live: false, matches: null, excerpt: null };
    assert.deepEqual(children, [
      { ...child, id: "agent-aaa0000000000001", title: "Count burrows", startedAt: at(1), lastAt: at(3), activeMs: 120_000, outcome: "done" },
      { ...child, id: "agent-aaa0000000000002", title: "Measure the ledge in metres", startedAt: at(2), lastAt: at(4), activeMs: 120_000, outcome: "failed" },
      { ...child, id: "agent-aaa0000000000003", title: "Listen with TOKEN=•••", startedAt: at(6), lastAt: at(7), activeMs: 60_000, outcome: null },
    ]);
    assert.deepEqual(row(ID.codex).children.map((c) => [c.id, c.title, c.outcome]), [[ID.codexChild, "Read the terns table", "done"], [ID.codexGrandchild, "Check one tern", "failed"]]);
    assert.deepEqual(everything.rows.filter((r) => r.live).map((r) => r.id), [`claude-code:${ID.now}`]);
    // Nobody typed a job's prompt, whether the run store or the prompt tells that it is one.
    assert.deepEqual([ID.jobByRun, ID.jobByPrompt, ID.worker, ID.inT3].map((id) => row(id).startedBy), ["agent", "agent", "agent", "me"]);
    assert.equal(row(ID.worker).title, "Please review the auk map for mistakes");
    assert.deepEqual([row(ID.inT3).mission, row(ID.inT3).project, row(ID.inT3).task], ["2026-12-10-cliff", "CLIFF", null], "the project of the mission whose log names it");
    assert.deepEqual([row(ID.codex).project, row(ID.codex).task], ["BIRDS", task.id]);
    assert.deepEqual([row(ID.twice).project, row(ID.twice).mission], [null, null]);

    // The filters, alone and together. Without by the owner's own.
    assert.deepEqual(await ids(""), idsOf(everything).filter((id) => ![ID.jobByPrompt, ID.jobByRun, ID.worker].some((x) => id.endsWith(x))));
    assert.deepEqual(await ids("?by=agents"), [`job:${ID.jobByPrompt}`, `job:${ID.jobByRun}`, `t3:${ID.worker}`]);
    assert.deepEqual(await ids("?where=codex,t3"), [`t3:${ID.inT3}`, `codex:${ID.codex}`, `t3:${ID.codexT3}`]);
    assert.deepEqual(await ids("?where=job"), [], "a job is nobody's own session");
    assert.deepEqual(await ids("?project=BIRDS"), [`claude-code:${ID.mine}`, `codex:${ID.codex}`]);
    assert.deepEqual(await ids("?project=CLIFF,none&where=t3"), [`t3:${ID.inT3}`, `t3:${ID.codexT3}`]);
    assert.deepEqual(await ids("?status=active"), [`claude-code:${ID.now}`]);
    assert.equal((await ids("?status=past&by=all")).length, 10);
    assert.deepEqual(await ids("?q=puffins&where=codex&project=BIRDS&status=past&by=me"), [`codex:${ID.codex}`]);
    const filtered = await list("?where=codex&q=puffins");
    assert.deepEqual([filtered.total, filtered.all, filtered.search], [1, 11, { searched: 1, of: 1, building: false, reason: null }]);
    for (const wrong of ["?where=claude", "?status=done", "?by=nobody", "?limit=0", "?limit=x", "?before=x"]) assert.equal((await answer(wrong)).status, 400, wrong);

    // Page by page: every session once, also where the times are equal.
    for (const limit of [1, 2, 3, 4]) {
      const seen: string[] = [];
      let next: string | null = "";
      while (next !== null) {
        const page: SessionList = await list(`?by=all&limit=${limit}${next ? `&before=${encodeURIComponent(next)}` : ""}`);
        assert.ok(page.rows.length <= limit && page.total === 11);
        seen.push(...idsOf(page));
        next = page.next;
      }
      assert.deepEqual(seen, idsOf(everything), `in pages of ${limit}`);
    }

    // The words of a session, and those only a subagent said.
    const puffins = await list("?q=PUFFINS");
    assert.deepEqual(puffins.rows.map((r) => [r.id, r.matches]), [[`claude-code:${ID.mine}`, 2], [`codex:${ID.codex}`, 2]]);
    assert.equal(puffins.rows[0].excerpt, "And the puffins of the south?", "the newest of them");
    assert.equal(puffins.rows[1].children[0].matches, 0, "the history copied from the parent is not the child's");
    const burrows = await list("?q=burrow");
    assert.deepEqual(burrows.rows.map((r) => [r.id, r.matches, r.excerpt]), [[`claude-code:${ID.mine}`, 0, null]]);
    assert.deepEqual(burrows.rows[0].children.map((c) => [c.matches, c.excerpt]), [[2, "Forty burrows."], [0, null], [1, "Listening to the burrows."]]);
    assert.equal((await list("?q=gannet")).total, 1, "the same session in two folders is one");
    const signs = await list("?q=" + encodeURIComponent('" * -'));
    assert.deepEqual([signs.total, signs.search?.reason], [0, "Type a letter or a number to search for."]);

    // By its address, also with the name of the tool that an old link has.
    const detail = async (address: string) => {
      const res = await GET(new Request("http://localhost/api/sessions?detail=" + address));
      return { status: res.status, d: (await res.json()) as SessionDetail };
    };
    for (const where of ["t3", "claude-code"]) {
      const { d } = await detail(`${where}:${ID.inT3}`);
      assert.deepEqual([d.sessionId, d.where, d.startedBy, d.project, d.task, d.mission, d.log, d.parent], [ID.inT3, "t3", "me", "CLIFF", null, "2026-12-10-cliff", "missions/2026-12-10-cliff/sessions/2026-12-10-first", null], where);
      assert.deepEqual([d.model, d.cwd], [undefined, tmp].map((x) => x ?? null), "what the file says of model and folder");
    }
    const own = (await detail(`claude-code:${ID.mine}`)).d;
    assert.deepEqual([own.log, own.task, own.model, own.tokens?.input], [null, task.id, "opus", 10], "no session log names it");
    assert.deepEqual([(await detail(`job:${ID.jobByRun}`)).d].map((d) => [d.where, d.startedBy, d.job]), [["job", "agent", "morning-report"]]);
    const sub = (await detail("claude-code:agent-aaa0000000000002")).d;
    assert.deepEqual([sub.sessionId, sub.parent, sub.startedBy, sub.label], ["agent-aaa0000000000002", `claude-code:${ID.mine}`, "agent", "Measure the ledge in metres"]);
    assert.deepEqual(sub.messages?.map((m) => m.role), ["user", "assistant"]);
    const cxChild = (await detail(`codex:${ID.codexChild}`)).d;
    assert.deepEqual([cxChild.parent, cxChild.where, cxChild.label, cxChild.messages?.length], [`codex:${ID.codex}`, "codex", "Read the terns table", 2]);
    assert.equal((await detail(`codex:${codexId(98)}`)).status, 404);
    // Today's page asks without an address, and gets what it always got.
    const plain = (await detail(ID.inT3)).d;
    assert.deepEqual(["where", "project", "task", "mission", "log", "parent"].filter((k) => k in plain), []);
    assert.equal((await detail("agent-aaa0000000000002")).status, 404);

    // A new line, and a session that is gone.
    fs.appendFileSync(path.join(claudeA, "projects", "C--work", `${ID.mine}.jsonl`), lines([{ sessionId: ID.mine, timestamp: at(61), ...claudeLine({ m: 61, agent: "The dovekie is new here." }) }]));
    fs.rmSync(path.join(claudeA, "projects", "C--work", `${ID.now}.jsonl`));
    forgetSessions();
    await indexed();
    assert.deepEqual(await ids("?q=dovekie"), [`claude-code:${ID.mine}`]);
    assert.deepEqual([(await list("?q=razorbill")).total, (await list("?by=all")).all], [0, 10]);

    // A home that is away: named without its path, its rows kept, also in the search, and back as before.
    const elsewhere = `${claudeB}-elsewhere`;
    fs.renameSync(claudeB, elsewhere);
    forgetSessions();
    const without = await list("?by=all&q=fulmars");
    assert.deepEqual(without.sources, [{ where: "claude-code", reason: "1 of its 2 folders can't be read." }]);
    assert.deepEqual([idsOf(without), without.all], [[`claude-code:${ID.away}`], 10]);
    fs.renameSync(elsewhere, claudeB);
    // One folder that is no folder.
    fs.renameSync(path.join(codex, "sessions"), path.join(codex, "elsewhere"));
    fs.writeFileSync(path.join(codex, "sessions"), "");
    forgetSessions();
    const broken = await list("?by=all&q=terns");
    assert.deepEqual([broken.sources, broken.all, idsOf(broken)], [[{ where: "codex", reason: "Its folder can't be read." }], 10, [`codex:${ID.codex}`]]);
    fs.rmSync(path.join(codex, "sessions"));
    fs.renameSync(path.join(codex, "elsewhere"), path.join(codex, "sessions"));
    forgetSessions();
    assert.deepEqual((await list("?by=all")).sources, []);

    // Switched to the workspace's own sessions: nothing of the other homes is left, not for a moment.
    process.env.DODD_SESSION_SOURCE = "workspace";
    const scoped = await list("?by=all&q=puffins");
    assert.deepEqual([scoped.all, scoped.rows, scoped.sources], [0, [], []]);
    delete process.env.DODD_SESSION_SOURCE;
    assert.equal((await list("?by=all")).all, 10);

    // The run store can't be read: named, and the run stands under its tool.
    const noRuns = mock.method(store, "runsBySession", () => { throw new Error(`cannot open ${tmp}`); });
    try {
      const l = await list("?by=all");
      assert.deepEqual(l.sources.map((s) => s.where), ["job"]);
      assert.ok(!JSON.stringify(l.sources).includes("cannot open"));
      assert.ok(idsOf(l).includes(`claude-code:${ID.jobByRun}`) && idsOf(l).includes(`job:${ID.jobByPrompt}`));
    } finally {
      noRuns.mock.restore();
    }

    // Without SQLite the list is whole and only the search is missing, with the reason.
    const real = process.getBuiltinModule;
    const noSqlite = mock.method(process, "getBuiltinModule", (id: string) => (id === "node:sqlite" ? undefined : real.call(process, id)));
    try {
      const l = await loadSessionList({ by: "all", q: "puffins" });
      assert.deepEqual([l.rows.length, l.all], [0, 10]);
      assert.match(l.search?.reason ?? "", /no full-text search/);
      const all = await loadSessionList({ by: "all" });
      assert.deepEqual([all.rows.length, all.rows[0].activeMs], [10, null]);
    } finally {
      noSqlite.mock.restore();
    }

    // The loader gives up to 500 rows, the route up to 100.
    for (let i = 0; i < 110; i++) claude(claudeA, claudeId(1000 + i), [{ m: 200 + i, me: `How long does flock number ${i} stay on the water` }]);
    forgetSessions();
    assert.equal((await list("?limit=500")).rows.length, 100);
    assert.equal((await loadSessionList({ limit: 500 })).rows.length, 117);
    assert.equal((await list()).rows.length, 50);
    await indexed();
    console.log("session list: passed");
  } finally {
    const { closeContentWatchers } = await import("../lib/content-watch");
    closeContentWatchers();
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    for (const [key, value] of old) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
