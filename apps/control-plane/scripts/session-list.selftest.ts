// @selftest react-server
// Self-test for the one list over the sessions of every agent: made-up homes of
// Claude Code and Codex with every kind of session, read through the readers,
// the index and GET /api/sessions/list as the dashboard does it, and one session
// by its address through GET /api/sessions?detail=. Run in apps/control-plane:
//   node --conditions=react-server --import tsx scripts/session-list.selftest.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
  ? { type: "user", message: { role: "user", content: s.me }, ...s.record }
  : { type: "assistant", message: { role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", content: [{ type: "text", text: s.agent }], usage: { input_tokens: 10, output_tokens: 5 } }, ...s.record });

function subagent(parent: string, folder: string, name: string, said: Said[], meta: object | null, home = claudeA) {
  const base = path.join(home, "projects", "C--work", parent, "subagents", folder);
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(path.join(base, `${name}.jsonl`), lines(said.map((s) => ({ sessionId: parent, isSidechain: true, agentId: name.slice(6), cwd: tmp, timestamp: at(s.m), ...claudeLine(s) }))));
  if (meta) fs.writeFileSync(path.join(base, `${name}.meta.json`), JSON.stringify(meta));
  return path.join(base, `${name}.jsonl`);
}

function codexFile(id: string, meta: object, records: object[], home = codex) {
  const file = path.join(home, "sessions", "2026", "12", "10", `rollout-2026-12-10T08-00-00-${id}.jsonl`);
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
  claude(claudeA, ID.jobByPrompt, [{ m: 101, me: "Read the file C:\\ws\\.dodd\\jobs\\prompts\\tidy-nests.md and follow all instructions in it exactly. Today's date is 2026-12-10 (use it wherever the prompt says <today> or YYYY-MM-DD)." }], { entrypoint: "sdk-cli" });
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

/** Nothing gets lost, or stands under somebody else, without a word. Homes of its own; every case is tried, so that one run names all that fail. */
async function nothingLost() {
  const listRoute = await import("../app/api/sessions/list/route");
  const { GET } = await import("../app/api/sessions/route");
  const { forgetSessions } = await import("../lib/data/session-list");
  const [homeA, homeB, homeC] = ["lost-a", "lost-b", "lost-codex"].map(dir);
  const machine = path.join(workspace, ".dodd", "machine.yaml");
  const before = fs.readFileSync(machine, "utf8");
  const homes = { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  const registry = `version: 1\nagentHomes:\n  claude:\n    extraHomes: [${JSON.stringify(homeB)}]\n`;
  fs.writeFileSync(machine, registry);
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: homeA, CODEX_HOME: homeC });

  const list = async (query = "?by=all"): Promise<SessionList> => {
    const res = await listRoute.GET(new Request("http://localhost/api/sessions/list" + query));
    const body = (await res.json()) as SessionList & { error?: string };
    assert.equal(res.status, 200, `${query}: ${body.error}`);
    return body;
  };
  const detail = async (address: string) => {
    const res = await GET(new Request("http://localhost/api/sessions?detail=" + address));
    return { status: res.status, d: (await res.json()) as SessionDetail & { error?: string } };
  };
  const find = async (word: string) => (await list(`?by=all&q=${word}`)).rows.map((r) => r.id);
  const indexed = async () => {
    for (let i = 0; i < 200; i++) {
      const { search } = await list("?by=all&q=anything");
      if (search && !search.building && search.searched === search.of) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail("the index is complete at some point");
  };
  const failed: string[] = [];
  const test = async (name: string, body: () => Promise<void> | void) => {
    try {
      await body();
      console.log(`ok ${name}`);
    } catch (error) {
      failed.push(name);
      console.error(`FAILED ${name}\n${(error as Error).message}`);
    }
  };

  const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(300_000) } };
  const pictured = (text: string) => [picture, { type: "text", text }] as unknown as string;
  const n = (i: number) => claudeId(500 + i);
  const agents = ["1", "2", "3"].map((i) => `agent-ccc000000000000${i}`);
  try {
    claude(homeA, n(1), [{ m: 1, me: pictured("What does the cormorant on this picture hold") }, { m: 2, agent: "A fish." }]);
    claude(homeA, n(2), [{ m: 2, me: pictured(`${NOTE}Describe the pelican on this picture`) }, { m: 3, agent: "It is asleep." }], { entrypoint: "t3-code" });
    claude(homeA, n(3), [{ m: 3, me: "Look after the three helpers of the heron" }, { m: 4, agent: "They are at work." }]);
    subagent(n(3), "", agents[0], [{ m: 3, me: `Count the bitterns ${"and so on ".repeat(8000)}` }, { m: 4, agent: "Two bitterns." }], null, homeA);
    for (const [i, meta] of [[1, { description: "Watch the egret" }], [2, null]] as const) {
      const file = subagent(n(3), "", agents[i], [], meta, homeA);
      fs.writeFileSync(file, '{"type":"user","mess');
      fs.utimesSync(file, new Date(at(4)), new Date(at(4)));
    }
    claude(homeA, n(4), [{ m: 5, me: "fix the login bug" }, { m: 6, agent: "The lapwing form works again." }]);
    claude(homeA, n(5), [{ m: 7, me: "hi, look at this" }, { m: 8, agent: "word ".repeat(16_000) }, { m: 9, me: "Now write the whole dunlin report from it, please" }]);
    claude(homeA, n(6), [{ m: 10, me: "<command-name>/survey</command-name><command-args>the coots</command-args>" }, { m: 11, agent: "Nine coots." }]);
    claude(homeA, n(7), [{ m: 11, me: "<command-name>/clear</command-name>" }]);
    claude(homeA, n(8), [{ m: 12, me: "Why did the run of C:\\ws\\.dodd\\jobs\\prompts\\tidy-nests.md stop last night" }]);
    claude(homeA, n(9), [{ m: 13, me: "Which copy of the grebe notes is the right one" }]);
    subagent(n(9), "", "agent-ddd0000000000001", [{ m: 13, me: "Only the older copy has the smew" }], null, homeA);
    claude(homeB, n(9), [{ m: 13, me: "Which copy of the grebe notes is the right one" }, { m: 20, agent: "The newer one, with the wigeon." }]);
    fs.copyFileSync(claude(homeA, n(10), [{ m: 14, me: "A session that somebody copied in the Explorer" }]), path.join(homeA, "projects", "C--work", `${n(10)} - Copy.jsonl`));
    claude(homeA, n(11), [{ m: 15, me: "Wait for the helper who counts the godwits" }]);
    const working = subagent(n(11), "", "agent-eee0000000000001", [{ m: 15, me: "Count the godwits" }], null, homeA);
    fs.writeFileSync(working, lines([{ sessionId: n(11), isSidechain: true, timestamp: new Date().toISOString(), ...claudeLine({ m: 0, me: "Count the godwits" }) }]));
    claude(homeB, n(12), [{ m: 16, me: "The second home alone knows the turnstone" }]);
    // "!" runs a shell command: what was typed and what came back are lines of the person.
    const shell = (m: number, typed: string, printed: string) => [{ m, me: "<local-command-caveat>Caveat: The messages below were generated by the user while running local commands.</local-command-caveat>", record: { isMeta: true } }, { m, me: `<bash-input>${typed}</bash-input>` }, { m, me: `<bash-stdout>${printed}</bash-stdout><bash-stderr></bash-stderr>` }];
    claude(homeA, n(13), [...shell(17, "git status", "On branch plover, nothing to commit, working tree clean"), { m: 18, agent: "The tree is clean." }]);
    claude(homeA, n(14), [...shell(17, "ls hides", "a long list of the hides ".repeat(20)), { m: 18, me: "Which hide shows the avocets" }, { m: 19, agent: "The northern one." }]);
    claude(homeA, n(15), shell(17, "ls", "a line with <command-name>/survey</command-name> in it"));
    claude(homeA, n(16), [shell(17, "ls", "the end of an older command")[2], { m: 18, agent: "I see the list." }]);
    codexFile(codexId(501), {}, [cx(17, "user", "fix it"), cx(18, "assistant", "The ruff is fixed."), ended(18)], homeC);
    forgetSessions();
    const all = await list();
    await indexed();
    const row = (id: string) => all.rows.find((r) => r.id.endsWith(id));

    await test("a session that starts with a picture has its title, its starter and its words", async () => {
      assert.deepEqual([1, 2].map((i) => [row(n(i))?.title, row(n(i))?.startedBy]), [["What does the cormorant on this picture hold", "me"], ["Describe the pelican on this picture", "agent"]]);
      assert.deepEqual([await find("cormorant"), await find("pelican")], [[`claude-code:${n(1)}`], [`t3:${n(2)}`]]);
    });
    await test("a subagent with a long or a broken first line stays below its session, and what can't be read is named", async () => {
      const children = row(n(3))!.children;
      assert.deepEqual(new Map(children.map((c) => [c.id, c.title.slice(0, 18)])), new Map([[agents[0], "Count the bitterns"], [agents[1], "Watch the egret"], [agents[2], "(empty session)"]]));
      assert.deepEqual(all.sources, [{ where: "claude-code", reason: "2 files or folders can't be read." }]);
      assert.deepEqual(await find("bitterns"), [`claude-code:${n(3)}`]);
    });
    await test("a session with only short messages is listed and found", async () => {
      assert.deepEqual([row(n(4))?.title, row(codexId(501))?.title], ["fix the login bug", "fix it"]);
      assert.deepEqual([await find("lapwing"), await find("ruff"), await find("login")], [[`claude-code:${n(4)}`], [`codex:${codexId(501)}`], [`claude-code:${n(4)}`]]);
    });
    await test("a short greeting, a long answer and then the request are one session", async () => {
      assert.ok(row(n(5)));
      assert.deepEqual(await find("dunlin"), [`claude-code:${n(5)}`]);
    });
    await test("a command that was answered is listed as it was typed, a command alone is not", () => {
      assert.deepEqual([row(n(6))?.title, row(n(7))], ["/survey the coots", undefined]);
    });
    await test("a shell command is titled as it was typed, and what it printed is never a title", async () => {
      assert.deepEqual([13, 14, 15, 16].map((i) => row(n(i))?.title), ["! git status", "Which hide shows the avocets", undefined, "(empty session)"]);
      const plain = (await (await GET(new Request("http://localhost/api/sessions?all=true&limit=100"))).json()) as { sessionId: string; label: string }[];
      assert.deepEqual([13, 14, 15].map((i) => plain.find((r) => r.sessionId === n(i))?.label), ["! git status", "Which hide shows the avocets", "! ls"]);
      assert.deepEqual([...all.rows.map((r) => r.title), ...plain.map((r) => r.label)].filter((t) => /<\/?bash-|Caveat:/.test(t)), []);
      const words = async (filter: string) => ((await (await GET(new Request(`http://localhost/api/sessions?all=true&filter=${encodeURIComponent(filter)}`))).json()) as { sessionId: string }[]).map((r) => r.sessionId);
      assert.deepEqual([await words("working tree clean"), await words("git status")], [[], [n(13)]]);
      const said = (await detail(`claude-code:${n(13)}`)).d.messages ?? [];
      assert.deepEqual([said.length, said[0]?.text], [2, "! git status"], "what came back is no message");
    });
    await test("a person who names a job's prompt is no job", async () => {
      assert.deepEqual([row(n(8))?.id, row(n(8))?.startedBy], [`claude-code:${n(8)}`, "me"]);
      assert.deepEqual([(await detail(`claude-code:${n(8)}`)).d].map((d) => [d.where, d.startedBy]), [["claude-code", "me"]]);
    });
    await test("of two copies the newer one shows, is searched and opens", async () => {
      assert.deepEqual([row(n(9))?.lastAt, row(n(9))?.children.map((c) => c.title)], [at(20), ["Only the older copy has the smew"]]);
      assert.deepEqual([await find("wigeon"), await find("smew")], [[`claude-code:${n(9)}`], [`claude-code:${n(9)}`]]);
      assert.equal((await detail(`claude-code:${n(9)}`)).d.messages?.length, 2);
    });
    await test("a file copied under another name has no row", () => {
      assert.deepEqual(all.rows.filter((r) => r.id.includes(n(10))).map((r) => r.id), [`claude-code:${n(10)}`]);
    });
    await test("a cursor leads through all rows", async () => {
      const seen: string[] = [];
      for (let next: string | null = ""; next !== null;) {
        const page: SessionList = await list(`?by=all&limit=1${next && `&before=${encodeURIComponent(next)}`}`);
        seen.push(...page.rows.map((r) => r.id));
        next = page.next;
      }
      assert.deepEqual(seen, all.rows.map((r) => r.id));
    });
    await test("a session whose subagent works is active", async () => {
      const active = await list("?by=all&status=active");
      assert.deepEqual(active.rows.map((r) => [r.id, r.live, r.children[0].live]), [[`claude-code:${n(11)}`, true, true]]);
    });

    // No permission can't be made the same way on every system, so the file system says it.
    const denied = (home: string) => {
      const refuse = (at: unknown) => { if (String(at).startsWith(home)) throw Object.assign(new Error(`EACCES: permission denied, '${at}'`), { code: "EACCES" }); };
      const stat = fs.statSync, dirs = fs.readdirSync;
      const mocks = [
        mock.method(fs, "statSync", ((p: string, o: object) => { refuse(p); return stat(p, o); }) as typeof fs.statSync),
        mock.method(fs, "readdirSync", ((p: string, o: object) => { refuse(p); return dirs(p, o as never); }) as unknown as typeof fs.readdirSync),
      ];
      return () => mocks.forEach((m) => m.mock.restore());
    };
    for (const [name, home, word, reason] of [
      ["first", homeA, "heron", "1 of its 2 folders can't be read."],
      ["second", homeB, "turnstone", "1 of its 2 folders can't be read. 2 files or folders can't be read."],
    ]) {
      await test(`the ${name} folder without permission is named, and its text stays`, async () => {
        assert.equal((await find(word)).length, 1, "it was there");
        const allow = denied(home);
        try {
          forgetSessions();
          assert.deepEqual((await list()).sources, [{ where: "claude-code", reason }]);
          await indexed();
        } finally {
          allow();
        }
        forgetSessions();
        // The first question after it is answered from what the index held all the time.
        assert.equal((await find(word)).length, 1, "it is still there");
      });
      forgetSessions();
      await indexed();
    }
    await test("a machine.yaml that can't be read is named, and the text of its folders stays", async () => {
      assert.equal((await find("turnstone")).length, 1, "it was there");
      fs.writeFileSync(machine, "version: 1\nagentHomes: [");
      forgetSessions();
      const { sources } = await list();
      assert.deepEqual(sources.map((s) => [s.where, s.reason.includes("The list of its further folders can't be read.")]), [["claude-code", true], ["codex", true]]);
      await indexed();
      fs.writeFileSync(machine, registry);
      forgetSessions();
      assert.equal((await find("turnstone")).length, 1, "it is still there");
    });
    fs.writeFileSync(machine, registry);
    forgetSessions();
    await indexed();
    await test("a session log that can't be read is named, and the list is whole", async () => {
      const { bumpContentGeneration } = await import("../lib/content-watch");
      const { sessionTracking } = await import("../lib/data/tasks");
      // A folder where the file should be fails on every system.
      const log = path.join(workspace, "content", "missions", "2026-12-10-cliff", "sessions", "2026-12-11-broken", "summary.md");
      fs.mkdirSync(log, { recursive: true });
      const whole = path.join(path.dirname(log), "..", "2026-12-11-whole");
      fs.mkdirSync(whole, { recursive: true });
      fs.writeFileSync(path.join(whole, "summary.md"), `---\nsession_id: ${n(4)}\n---\n# Logged\n`);
      bumpContentGeneration();
      try {
        assert.equal(sessionTracking().logsUnread, true, "the logs can't be read");
        const l = await list();
        assert.equal(l.all, all.all);
        assert.deepEqual(l.sources.filter((s) => s.where === "logs"), [{ where: "logs", reason: "A session log can't be read, so missions can be missing." }]);
        assert.equal((await detail(`claude-code:${n(4)}`)).d.mission, "2026-12-10-cliff", "the other logs still say their mission");
        // Every session still opens by its address, not only those the log doesn't name.
        for (const address of [`claude-code:${n(8)}`, `codex:${codexId(501)}`]) {
          const { status, d } = await detail(address);
          assert.deepEqual([status, `${d.where}:${d.sessionId}`, d.mission, d.logsUnread], [200, address, null, true], address);
        }
      } finally {
        fs.rmSync(path.dirname(log), { recursive: true });
        fs.rmSync(whole, { recursive: true });
        bumpContentGeneration();
      }
    });
    await test("a folder of session logs that can't be opened is named, and what the others say stays", async () => {
      const { bumpContentGeneration } = await import("../lib/content-watch");
      const missions = path.join(workspace, "content", "missions");
      const logged = path.join(missions, "2026-12-10-cliff", "sessions", "2026-12-12-turnstone", "summary.md");
      const locked = path.join(missions, "2026-12-13-locked");
      fs.mkdirSync(path.dirname(logged), { recursive: true });
      fs.writeFileSync(logged, `---\nsession_id: ${n(4)}\n---\n# Logged\n`);
      fs.mkdirSync(path.join(locked, "sessions"), { recursive: true });
      fs.writeFileSync(path.join(locked, "README.md"), "---\nstatus: active\n---\n# Locked\n");
      const logs = async () => { const l = await list(); return [l.sources.filter((s) => s.where === "logs").map((s) => s.reason), l.rows.find((r) => r.id.endsWith(n(4)))?.mission]; };
      bumpContentGeneration();
      const allow = denied(path.join(locked, "sessions"));
      syncBuiltinESMExports();
      try {
        assert.deepEqual(await logs(), [["A session log can't be read, so missions can be missing."], "2026-12-10-cliff"]);
        assert.deepEqual([(await detail(`claude-code:${n(4)}`)).d, (await detail(`claude-code:${n(8)}`)).d].map((d) => [d.mission, d.logsUnread]), [["2026-12-10-cliff", true], [null, true]]);
      } finally {
        allow();
        syncBuiltinESMExports();
        bumpContentGeneration();
      }
      assert.deepEqual(await logs(), [[], "2026-12-10-cliff"], "it is whole again");
      for (const dir of [path.dirname(logged), locked]) fs.rmSync(dir, { recursive: true });
      bumpContentGeneration();
    });
    await test("a listed home that is missing takes no place of the ten that are read, and is named", async () => {
      const homes = Array.from({ length: 11 }, (_, i) => path.join(tmp, `many-${i}`));
      const empty = dir("many-empty");
      homes.slice(1).forEach((home, i) => claude(home, n(40 + i), [{ m: 30 + i, me: `Which bay does the sandpiper of home ${i + 1} like` }]));
      fs.writeFileSync(machine, `version: 1\nagentHomes:\n  claude:\n    extraHomes: ${JSON.stringify([homes[0], empty, ...homes.slice(1)])}\n`);
      forgetSessions();
      try {
        const l = await list("?by=all&limit=100");
        assert.deepEqual(homes.slice(1).map((_, i) => l.rows.some((r) => r.id.endsWith(n(40 + i)))), Array(10).fill(true), "the tenth, too");
        assert.match(l.sources.find((s) => s.where === "claude-code")!.reason, /^1 of its 12 folders can't be read\./, "the missing one; one without a session folder is only not used");
      } finally {
        fs.writeFileSync(machine, registry);
        forgetSessions();
      }
    });
    await test("a task file that can't be read is named, because its sessions show without it", async () => {
      const file = path.join(workspace, "content", "tasks", "T-0900-broken.md");
      const said = async () => (await list()).sources.filter((s) => s.where === "tasks");
      const named = [{ where: "tasks", reason: "content/tasks/T-0900-broken.md can't be read, so sessions can miss their task and project." }];
      fs.mkdirSync(path.dirname(file), { recursive: true });
      assert.deepEqual(await said(), [], "no such file: nothing to say");
      try {
        fs.writeFileSync(file, "---\ntitle: [\n---\n");
        assert.deepEqual(await said(), named, "damaged");
        assert.equal((await detail(`claude-code:${n(8)}`)).d.tasksUnread, true, "and a session opened says so");
        // Another size, so the store reads it again rather than showing what it kept.
        fs.writeFileSync(file, "---\ntitle: Fine to read\nstatus: todo\nowner: me\n---\n\nIts notes.\n");
        fs.chmodSync(file, 0);
        let open = true;
        try { fs.readFileSync(file); } catch { open = false; }
        if (!open) assert.deepEqual(await said(), named, "not allowed");
      } finally {
        fs.rmSync(file, { force: true });
      }
      assert.deepEqual(await said(), []);
    });
    await test("a reader that fails tells no path, neither in the answer nor in the log", async () => {
      const said: string[] = [];
      const exists = fs.existsSync;
      const noReader = mock.method(fs, "existsSync", (p: string) => !/claude-sessions\.cjs$/.test(String(p)) && exists(p));
      const out = [process.stdout, process.stderr].map((s) => mock.method(s, "write", ((text: string) => { said.push(String(text)); return true; }) as typeof s.write));
      let answer: Awaited<ReturnType<typeof detail>>;
      try {
        answer = await detail(`claude-code:${n(12)}`);
      } finally {
        out.forEach((o) => o.mock.restore());
        noReader.mock.restore();
      }
      assert.ok(noReader.mock.calls.some((c) => /claude-sessions\.cjs$/.test(String(c.arguments[0]))), "the reader was looked for");
      assert.deepEqual([answer.status, answer.d], [500, { error: "The session can't be read." }]);
      assert.ok(!said.join("").includes("claude-sessions.cjs"), said.join(""));
    });
    assert.deepEqual(failed, []);
  } finally {
    Object.assign(process.env, homes);
    fs.writeFileSync(machine, before);
    forgetSessions();
  }
}

/** A name is a record of its own in a transcript, or a line in Codex's session_index.jsonl: no message, so the index of the messages never holds it. */
async function foundByName() {
  const { GET } = await import("../app/api/sessions/list/route");
  const { forgetSessions } = await import("../lib/data/session-list");
  const [home, codexHome] = ["named", "named-codex"].map(dir);
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, CODEX_HOME: codexHome });
  const n = (i: number) => claudeId(700 + i);
  const list = async (query: string): Promise<SessionList> => {
    const res = await GET(new Request("http://localhost/api/sessions/list" + query));
    assert.equal(res.status, 200);
    return (await res.json()) as SessionList;
  };
  const ask = (typed: string) => list(`?by=all&q=${encodeURIComponent(typed)}`);
  const find = async (typed: string) => (await ask(typed)).rows.map((r) => r.id.split(":")[1]).sort();
  const indexed = async () => {
    for (let i = 0; i < 200; i++) {
      const { search } = await ask("anything");
      if (search && !search.building && search.searched === search.of) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail("the index is complete at some point");
  };
  const named = (name: string): Said => ({ m: 9, agent: "", record: { type: "custom-title", customTitle: name, message: undefined } });
  const rename = (file: string, id: string, name: string) => {
    fs.appendFileSync(file, lines([{ sessionId: id, type: "custom-title", customTitle: name }]));
    forgetSessions();
  };
  const key = `ghp_${"a1B2".repeat(9)}`;
  const long = `Osprey ${"very long name ".repeat(30)}finalword`;

  const renamed = claude(home, n(1), [{ m: 1, me: "Please look at the first thing" }, named("Curlew plan"), { m: 10, agent: "Done." }]);
  claude(home, n(2), [{ m: 2, me: "Sort the sandpiper pictures" }, named("Sort the sandpiper pictures")]);
  claude(home, n(3), [{ m: 3, me: "A thing with a long name" }, named(long)]);
  claude(home, n(4), [{ m: 4, me: "Other alphabets here" }, named("Чайка Նոր Տարի café 東京の鳥")]);
  claude(home, n(5), [{ m: 5, me: "<command-name>/survey</command-name>" }, { m: 6, agent: "Nothing." }]);
  claude(home, n(6), [{ m: 6, me: "Nothing to see" }, named(`Gull ${key} API_KEY=hunter2hunter2`)]);
  claude(home, n(7), [{ m: 7, agent: "Only an answer." }]);
  const gone = claude(home, n(8), [{ m: 8, me: "Soon deleted" }, named("Whimbrel notes")]);
  const thread = codexId(701);
  codexFile(thread, {}, [cx(1, "user", "Fix the thing in the harbour"), cx(2, "assistant", "Fixed.")], codexHome);
  const threads = path.join(codexHome, "session_index.jsonl");
  fs.writeFileSync(threads, lines([{ id: thread, thread_name: "Dunlin one" }]));

  forgetSessions();
  // Before the index has read anything: the names come from the list itself.
  fs.rmSync(path.join(workspace, ".dodd", "cache", "sessions-index"), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  assert.deepEqual(await find("curlew"), [n(1)], "a name is found before the index is built");
  await indexed();

  assert.deepEqual(await find("curlew plan"), [n(1)]);
  const [hit] = (await ask("curl")).rows;
  assert.deepEqual([hit.title, hit.matches, hit.excerpt], ["Curlew plan", 0, null], "by the beginning of a word, with no message to show");
  assert.deepEqual(await find("curlew first"), [], "every word in the name, or every word in one message");

  rename(renamed, n(1), "Avocet plan");
  rename(renamed, n(1), "Godwit plan");
  await indexed();
  assert.deepEqual([await find("godwit"), await find("curlew"), await find("avocet")], [[n(1)], [], []], "the last name only");

  assert.deepEqual(await find("dunlin"), [thread]);
  for (const name of ["Knot two", "Ruff three"]) fs.appendFileSync(threads, lines([{ id: thread, thread_name: name }]));
  forgetSessions();
  assert.deepEqual([await find("ruff"), await find("knot"), await find("dunlin")], [[thread], [], []], "Codex: the last name only, although the transcript did not change");

  const twice = (await ask("sandpiper")).rows;
  assert.deepEqual(twice.map((r) => [r.id.split(":")[1], r.matches]), [[n(2), 1]], "a name equal to the first line is one row");

  // A title has at most 240 characters, and that is what is searched.
  assert.deepEqual([await find("osprey very"), await find("finalword")], [[n(3)], []]);
  for (const typed of ["чайка", "ЧАЙ", "նոր տարի", "cafe", "CAFÉ", "東京"]) assert.deepEqual(await find(typed), [n(4)], typed);

  assert.deepEqual([await find("empty"), await find("session")], [[], []], "what stands for a missing name is none");
  assert.ok((await list("?by=all")).rows.some((r) => r.id.endsWith(n(7)) && r.title === "(empty session)"), "such a session is in the list");

  assert.deepEqual(await find("gull"), [n(6)]);
  for (const typed of [key, key.slice(0, 12), "ghp", "a1B2", "hunter2hunter2", "hunt", "gull ghp", "gull a1B2"]) assert.deepEqual(await find(typed), [], `${typed} is not found`);
  const index = path.join(workspace, ".dodd", "cache", "sessions-index");
  const bytes = Buffer.concat(fs.readdirSync(index).map((f) => fs.readFileSync(path.join(index, f)))).toString("latin1");
  for (const part of ["Godwit", "Curlew", "Whimbrel", "ghp_", "a1B2", "hunter2"]) assert.ok(!bytes.includes(part), `${part} is not in the index files`);

  assert.deepEqual(await find("whimbrel"), [n(8)]);
  fs.rmSync(gone);
  forgetSessions();
  assert.deepEqual(await find("whimbrel"), [], "a deleted session is not found by its name");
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
      startedAt: at(0), lastAt: at(60), live: false, outcome: null, activeMs: 5 * 60_000, project: "BIRDS", task: task.id, taskKey: "BIRDS-1", mission: null, parent: null, matches: null, excerpt: null,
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
    assert.deepEqual([filtered.total, filtered.all, filtered.search], [1, 11, { searched: 1, of: 1, building: false, reason: null, retry: true }]);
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
    assert.deepEqual([signs.total, signs.search?.reason, signs.search?.retry], [0, "Type a letter or a number to search for.", false]);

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
      assert.equal(l.search?.retry, false, "only another Node helps");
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
    await nothingLost();
    await foundByName();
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
