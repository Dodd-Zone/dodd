// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Extra Claude config dirs and Codex homes (agentHomes.<agent>.extraHomes in
// .dodd/machine.yaml): the Sessions list, search, detail, tabs and untracked
// detection read every root, a duplicate id shows once, and with the key unset
// nothing changes (no `root` field, only the primary home).

const prompt = (word: string) => `Why does the ${word} worker keep timing out on staging today`;
const ID = {
  onlyA: "c1aude00-0000-4000-8000-0000000000a1",
  onlyB: "c1aude00-0000-4000-8000-0000000000b1",
  dup: "c1aude00-0000-4000-8000-0000000000d1",
  codexA: "01a0aaaa-0000-7000-8000-0000000000a1",
  codexB: "01a0aaaa-0000-7000-8000-0000000000b1",
};

/** `cwd`: the folder the session ran in; null: the transcript names none. */
function claudeTranscript(home: string, id: string, word: string, cwd: string | null = home) {
  const dir = path.join(home, "projects", "C--fixture");
  fs.mkdirSync(dir, { recursive: true });
  const line = { type: "user", sessionId: id, cwd: cwd ?? undefined, timestamp: new Date().toISOString(), message: { role: "user", content: prompt(word) } };
  // The deep (title) search skips transcripts shorter than five lines.
  const reply = (n: number) => ({ type: "assistant", sessionId: id, cwd: cwd ?? undefined, timestamp: new Date().toISOString(), message: { role: "assistant", content: [{ type: "text", text: "Looking at it, step " + n }] } });
  fs.writeFileSync(path.join(dir, id + ".jsonl"), [line, reply(1), reply(2), reply(3), reply(4)].map((r) => JSON.stringify(r)).join("\n") + "\n");
}

function codexTranscript(home: string, id: string, word: string) {
  const file = path.join(home, "sessions", "2026", "12", "06", `rollout-2026-12-06T00-00-00-${id}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const timestamp = new Date().toISOString();
  fs.writeFileSync(file, [
    { type: "session_meta", timestamp, payload: { id, cwd: home, timestamp, originator: "codex-tui", source: "cli" } },
    { type: "response_item", timestamp, payload: { type: "message", role: "user", content: [{ type: "input_text", text: prompt(word) }] } },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
}

/** The reader of `home` never answers. Its 20 seconds are 4 here, and the clock is moved by hand. */
async function hangingReader(workspace: string, home: string, work: (asked: (tree: boolean) => number, later: (ms: number) => void, repair: () => void) => Promise<void>) {
  const hang = path.join(workspace, "hang.cjs"), log = path.join(workspace, "asked.log");
  fs.writeFileSync(log, "");
  fs.writeFileSync(hang, `if (process.env.CLAUDE_CONFIG_DIR === ${JSON.stringify(home)}) {
  require("fs").appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(" ") + "\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000);
}\n`);
  const options = process.env.NODE_OPTIONS, now = Date.now, timeout = globalThis.setTimeout;
  const repair = () => {
    if (options === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = options;
  };
  process.env.NODE_OPTIONS = `${options ?? ""} --require "${hang.replace(/\\/g, "/")}"`.trim();
  globalThis.setTimeout = ((run: () => void, ms?: number, ...rest: []) => timeout(run, ms === 20_000 ? 4_000 : ms, ...rest)) as typeof setTimeout;
  let moved = 0;
  Date.now = () => now() + moved;
  try {
    await work(
      (tree) => fs.readFileSync(log, "utf8").split("\n").filter((line) => line && line.includes("--tree") === tree).length,
      (ms) => { moved += ms; },
      repair,
    );
  } finally {
    repair();
    Date.now = now;
    globalThis.setTimeout = timeout;
  }
}

/** Waits for what happens beside an answer. */
async function until(what: string, holds: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await holds()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(what);
}

async function main() {
  const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `dodd-extra-homes-${name}-`));
  const workspace = tmp("ws");
  const [claudeA, claudeB, codexA, codexB] = ["claude-a", "claude-b", "codex-a", "codex-b"].map(tmp);
  const old = { DODD_HOME: process.env.DODD_HOME, DODD_SESSION_SOURCE: process.env.DODD_SESSION_SOURCE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, CODEX_HOME: process.env.CODEX_HOME };
  process.env.DODD_HOME = workspace;
  delete process.env.DODD_SESSION_SOURCE;
  process.env.CLAUDE_CONFIG_DIR = claudeA;
  process.env.CODEX_HOME = codexA;

  try {
    claudeTranscript(claudeA, ID.onlyA, "alpha");
    claudeTranscript(claudeA, ID.dup, "gamma");
    claudeTranscript(claudeB, ID.onlyB, "bravo");
    claudeTranscript(claudeB, ID.dup, "gamma");
    codexTranscript(codexA, ID.codexA, "alpha");
    codexTranscript(codexB, ID.codexB, "bravo");
    fs.mkdirSync(path.join(workspace, "content", "missions", "general", "sessions"), { recursive: true });
    fs.mkdirSync(path.join(workspace, ".dodd"), { recursive: true });

    const { GET } = await import("../app/api/sessions/route");
    const { sessionAgentOf, sessionResumeInfo, sessionAgentTabs, untrackedSessions } = await import("../lib/data/sessions");
    const get = (query = "") => GET(new Request("http://localhost/api/sessions" + query));
    const rows = async (query = "") => (await (await get(query)).json()) as Array<{ sessionId: string; root?: string; tracked?: boolean }>;
    const ids = async (query = "") => (await rows(query)).map((r) => r.sessionId).sort();

    // Key unset: today's behaviour. Only the primary home, and rows carry no root.
    assert.deepEqual(await ids(), [ID.onlyA, ID.dup].sort());
    assert.ok((await rows()).every((r) => r.root === undefined), "no root field while the key is unset");
    assert.equal(sessionAgentTabs().find((t) => t.id === "claude")?.count, 2);
    // Which agent a session id belongs to (a task lists ids only; its resume command depends on the agent).
    assert.equal(sessionAgentOf(ID.onlyA), "claude");
    assert.equal(sessionAgentOf(ID.codexA), "codex");
    assert.equal(sessionAgentOf(ID.onlyB), null, "a transcript in a root that is not configured is unknown");
    assert.equal(sessionAgentOf("not-a-session-id"), null);
    assert.deepEqual((await untrackedSessions()).map((s) => s.sessionId).sort(), [ID.onlyA, ID.dup].sort());

    // Key set: both Claude config dirs (and both Codex homes) list. Relative, missing and repeated entries are dropped.
    const machine = path.join(workspace, ".dodd", "machine.yaml");
    fs.writeFileSync(machine, [
      "version: 1",
      "agentHomes:",
      "  claude:",
      `    extraHomes: [${JSON.stringify(claudeB)}, ${JSON.stringify(claudeA)}, "relative/dir", ${JSON.stringify(path.join(workspace, "missing"))}]`,
      "  codex:",
      `    extraHomes: [${JSON.stringify(codexB)}]`,
      "",
    ].join("\n"));
    const merged = await rows();
    assert.deepEqual(merged.map((r) => r.sessionId).sort(), [ID.onlyA, ID.onlyB, ID.dup].sort(), "both roots list; the duplicate id shows once");
    const rootOf = (id: string) => merged.find((r) => r.sessionId === id)?.root;
    assert.equal(rootOf(ID.onlyA), claudeA);
    assert.equal(rootOf(ID.onlyB), claudeB);
    assert.equal(rootOf(ID.dup), claudeA, "a duplicate id keeps the primary root");
    assert.equal((await rows("?limit=2")).length, 2);

    // The names that Providers writes beside the folders change nothing here: the same folders are read.
    fs.appendFileSync(machine, `    names:\n      ${JSON.stringify(codexB)}: Second computer\n`);
    assert.deepEqual((await rows()).map((r) => r.sessionId).sort(), [ID.onlyA, ID.onlyB, ID.dup].sort());
    assert.deepEqual(await ids("?agent=codex&all=true"), [ID.codexA, ID.codexB].sort());

    // Search by title (deep) and by session id.
    assert.deepEqual(await ids("?filter=bravo"), [ID.onlyB], "a title search reaches the extra root");
    assert.deepEqual(await ids("?filter=alpha"), [ID.onlyA]);
    assert.deepEqual(await ids("?id=" + ID.onlyB), [ID.onlyB], "a session id finds the extra root's row");
    const detail = await (await get("?detail=" + ID.onlyB)).json();
    assert.equal(detail.sessionId, ID.onlyB);
    assert.equal(detail.root, claudeB);
    assert.equal((await (await get("?detail=" + ID.onlyA)).json()).root, claudeA);
    assert.equal((await get("?detail=c1aude00-0000-4000-8000-0000000000ff")).status, 404);

    // Tabs and untracked detection count every root.
    assert.equal(sessionAgentTabs().find((t) => t.id === "claude")?.count, 4, "tab counts files of every root");
    assert.deepEqual((await untrackedSessions()).map((s) => s.sessionId).sort(), [ID.onlyA, ID.onlyB, ID.dup].sort());

    // A session log that names the extra root's session accounts for it (session_log_write only checks the id's shape).
    const folder = path.join(workspace, "content", "missions", "general", "sessions", "2026-12-13-extra-root");
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "summary.md"), `---\nsession_id: ${ID.onlyB}\ntype: session\n---\n# Logged\n`);
    // The mission-log index follows file-watch events, so give it a moment.
    let untracked: string[] = [];
    for (let i = 0; i < 40; i++) {
      untracked = (await untrackedSessions()).map((s) => s.sessionId).sort();
      if (!untracked.includes(ID.onlyB)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.deepEqual(untracked, [ID.onlyA, ID.dup].sort(), "a logged session leaves the untracked list");
    assert.equal((await rows("?id=" + ID.onlyB))[0]?.tracked, true);

    // Codex has the same limitation, and the same key.
    assert.deepEqual(await ids("?agent=codex&all=true"), [ID.codexA, ID.codexB].sort());
    assert.equal((await rows("?agent=codex&all=true")).find((r) => r.sessionId === ID.codexB)?.root, codexB);
    assert.equal((await (await get("?agent=codex&detail=" + ID.codexB)).json()).sessionId, ID.codexB);

    // Whose sessions: chosen in every root before the cap, so newer worker sessions of one root hide nothing of the other.
    {
      const workers = [1, 2, 3].map((n) => `c1aude00-0000-4000-8000-0000000000e${n}`);
      workers.forEach((id, i) => {
        claudeTranscript(i ? claudeB : claudeA, id, "whale");
        const file = path.join(i ? claudeB : claudeA, "projects", "C--fixture", id + ".jsonl");
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("Why does the", '[T3 Code: the agent in T3 thread \\"0a1b\\" sent this message, not the user.] Why does the'));
        const later = new Date(Date.now() + 60_000);
        fs.utimesSync(file, later, later);
      });
      const mine = [ID.onlyA, ID.onlyB, ID.dup].sort();
      assert.deepEqual(await ids("?limit=3"), workers, "without by the newest are listed, and those are the worker sessions");
      assert.deepEqual(await ids("?limit=3&by=me"), mine);
      assert.deepEqual(await ids("?limit=4&by=agents"), workers);
      assert.deepEqual(await ids("?limit=30&by=all"), [...mine, ...workers].sort());
      assert.deepEqual(await ids("?filter=worker&by=me"), mine, "a search too");
      assert.deepEqual(await ids("?filter=worker&by=agents"), workers);
      assert.equal((await get("?by=nobody")).status, 400, "an unknown value is refused");
      // By its address a worker session opens, whatever the list shows. (Its own limit: the plain list was cached before these files.)
      assert.deepEqual(await ids("?limit=31&by=me&id=" + workers[0]), [workers[0]]);
      const opened = await (await get("?by=me&detail=" + workers[1])).json();
      assert.deepEqual([opened.sessionId, opened.startedBy, opened.ranIn], [workers[1], "agent", null]);
      workers.forEach((id, i) => fs.rmSync(path.join(i ? claudeB : claudeA, "projects", "C--fixture", id + ".jsonl")));
    }

    // A further home whose reader fails: the Feed shows the others and says that some are missing, until the next reading that works.
    {
      const { loadFeed } = await import("../lib/data/feed");
      /** `kept`: the sessions of the home that fails are there from an earlier reading. */
      const partly = async (kept: boolean, slow = false) => {
        const feed = await loadFeed({ type: ["session"], limit: 50 });
        assert.deepEqual(feed.unread.map((u) => [u.source, u.reason]), [["sessions", slow ? "Reading the sessions of Claude Code takes too long, so some may be missing." : "Some sessions of Claude Code can't be read."]]);
        const refs = feed.rows.map((r) => r.ref);
        assert.deepEqual([ID.onlyA, ID.onlyB, ID.codexB].map((id) => refs.includes(id)), [true, kept, true]);
      };
      // A reader that runs into its time limit is waited for once. Then the answer comes at once, with what was read before, and the reader is asked beside it.
      const slowReader = async (feed: typeof loadFeed) => {
        const { forgetSessions } = await import("../lib/data/session-list");
        assert.deepEqual(await ids("?limit=41"), [ID.onlyA, ID.onlyB, ID.dup].sort());
        await hangingReader(workspace, claudeB, async (asked, later, repair) => {
          const ask = async () => { forgetSessions(); await partly(true, true); };
          await ask();
          assert.equal(asked(true), 1);
          await ask();
          assert.equal(asked(true), 1, "not asked again at once");
          later(31_000);
          await ask();
          await until("asked beside the answer", () => asked(true) === 2);
          await ask();
          assert.equal(asked(true), 2, "one at a time");
          const { sessionFamily } = await import("../lib/data/session-list");
          // Without the further home that isn't there, which counts as one that can't be read.
          const listed = fs.readFileSync(machine, "utf8");
          fs.writeFileSync(machine, listed.replace(`, ${JSON.stringify(path.join(workspace, "missing"))}`, ""));
          forgetSessions();
          const { unread, slow } = await sessionFamily(ID.onlyA, null, false);
          fs.writeFileSync(machine, listed);
          forgetSessions();
          assert.deepEqual([unread, slow], [false, true], "an open session says that it is slow, not damaged");

          // The list of one agent, the same: the other folder's sessions, and no second wait.
          const list = async (limitMs?: number) => assert.deepEqual((await untrackedSessions(limitMs)).map((s) => s.sessionId).sort(), [ID.onlyA, ID.dup].sort());
          // A caller with a shorter limit says nothing about the reader, so the next one still waits for it.
          later(31_000);
          await list(3_000);
          const before = asked(false);
          later(31_000);
          await list();
          assert.equal(asked(false), before + 1);
          later(31_000);
          await list();
          await until("the list's reader is asked beside the answer", () => asked(false) === before + 2);

          // What it said before stays, and so it does for the one folder whose reader is slow. A list that was never read lacks that folder.
          for (let twice = 0; twice < 2; twice++) {
            later(31_000);
            assert.deepEqual(await ids("?limit=41"), [ID.onlyA, ID.onlyB, ID.dup].sort());
          }
          assert.deepEqual(await ids("?limit=42"), [ID.onlyA, ID.dup].sort());

          // One session of that folder: waited for once, then it says so at once and is read beside the answer.
          const { sessionDetail, SessionReaderTimeout } = await import("../lib/data/sessions");
          const open = () => assert.rejects(sessionDetail(ID.onlyB, ["--detail", ID.onlyB, "--tree"], "claude"), SessionReaderTimeout);
          const details = asked(true);
          await open();
          assert.equal(asked(true), details + 1);
          await open();
          assert.equal(asked(true), details + 1, "no second wait");
          later(31_000);
          await open();
          await until("the session is read beside the answer", () => asked(true) === details + 2);

          repair();
          later(31_000);
          await until("the reader that works again is found", async () => {
            forgetSessions();
            const found = await feed({ type: ["session"], limit: 50 });
            later(31_000);
            return !found.unread.length && found.rows.some((r) => r.ref === ID.onlyB);
          });
        });
        forgetSessions();
        assert.deepEqual((await feed({ type: ["session"], limit: 50 })).unread, []);
      };
      // Its folder is whole, but the reader's process ends with an error.
      const crash = path.join(workspace, "crash.cjs");
      fs.writeFileSync(crash, `if (process.env.CLAUDE_CONFIG_DIR === ${JSON.stringify(claudeB)}) process.exit(1);\n`);
      const options = process.env.NODE_OPTIONS;
      process.env.NODE_OPTIONS = `${options ?? ""} --require "${crash.replace(/\\/g, "/")}"`.trim();
      try {
        await partly(false);
      } finally {
        if (options === undefined) delete process.env.NODE_OPTIONS;
        else process.env.NODE_OPTIONS = options;
      }
      assert.deepEqual((await loadFeed({ type: ["session"], limit: 50 })).unread, [], "a reading that failed is not kept");
      await slowReader(loadFeed);
      // The list of the further homes is damaged: which ones they are is not known. Repaired, the next answer has them.
      const homes = fs.readFileSync(machine);
      fs.writeFileSync(machine, "projects: [\n");
      const damaged = await loadFeed({ type: ["session"], limit: 50 });
      fs.writeFileSync(machine, homes);
      assert.match(damaged.unread.map((u) => u.reason).join(), /^Some sessions of Claude Code(?: and Codex)? can't be read\.$/);
      assert.ok(damaged.rows.some((r) => r.ref === ID.onlyA));
      assert.deepEqual((await loadFeed({ type: ["session"], limit: 50 })).unread, []);
      // A file in the place of its folder.
      const folder = path.join(claudeB, "projects");
      fs.renameSync(folder, folder + ".kept");
      fs.writeFileSync(folder, "");
      await partly(true);
      fs.rmSync(folder);
      // Nothing there at all is no fault here.
      const quiet = async () => assert.deepEqual((await loadFeed({ type: ["session"], limit: 50 })).unread, []);
      await quiet();
      fs.renameSync(folder + ".kept", folder);
      await quiet();
      // Closed: the home, its folder, or one project in it. (Windows and an administrator have no such modes.)
      const project = path.join(folder, "C--fixture");
      fs.chmodSync(project, 0);
      let closes = false;
      try { fs.readdirSync(project); } catch { closes = true; }
      fs.chmodSync(project, 0o755);
      if (closes) {
        const { forgetSessions } = await import("../lib/data/session-list");
        for (const [dir, mode] of [[claudeB, 0], [claudeB, 0o444], [folder, 0], [folder, 0o444], [project, 0]] as const) {
          fs.chmodSync(dir, mode);
          forgetSessions();
          const { unread } = await loadFeed({ type: ["session"], limit: 50 });
          fs.chmodSync(dir, 0o755);
          assert.deepEqual(unread.map((u) => u.reason), ["Some sessions of Claude Code can't be read."], `${path.basename(dir)} ${mode.toString(8)}`);
        }
        forgetSessions();
        await quiet();
      }
    }

    // Unreadable or removed key: back to the primary home only.
    fs.writeFileSync(machine, "version: 1\nagentHomes: [not, a, mapping]\n");
    assert.deepEqual(await ids(), [ID.onlyA, ID.dup].sort(), "an invalid registry adds no root");
    fs.rmSync(machine);
    assert.deepEqual(await ids(), [ID.onlyA, ID.dup].sort());
    assert.ok((await rows()).every((r) => r.root === undefined));
    assert.deepEqual(await ids("?agent=codex&all=true"), [ID.codexA]);

    // The folder a resume command changes to (the Sessions page's cwd and cwdExists, from the same reader's detail).
    assert.deepEqual(await sessionResumeInfo(ID.onlyA), { agent: "claude", cwd: claudeA, cwdExists: true });
    assert.deepEqual(await sessionResumeInfo(ID.codexA), { agent: "codex", cwd: codexA, cwdExists: true });
    assert.equal(await sessionResumeInfo("not-a-session-id"), null);

    // Whether that folder is there is looked at on every request, though the transcript, and with it the answer kept, stays.
    {
      const [moved, homeless] = ["c1aude00-0000-4000-8000-0000000000f1", "c1aude00-0000-4000-8000-0000000000f2"];
      const project = path.join(workspace, "a-worktree");
      fs.mkdirSync(project);
      claudeTranscript(claudeA, moved, "delta", project);
      claudeTranscript(claudeA, homeless, "echo", null);
      const there = async (id: string) => (await sessionResumeInfo(id))?.cwdExists;
      assert.equal(await there(moved), true);
      fs.rmdirSync(project);
      assert.equal(await there(moved), false, "the folder is gone: a resume command must not lead into it");
      assert.equal((await (await get("?detail=" + moved)).json()).cwdExists, false, "nor on the Sessions page");
      fs.mkdirSync(project);
      assert.equal(await there(moved), true, "and it is back");
      // A transcript without a folder: the reader names the transcript's, which never counts as one.
      assert.deepEqual([await there(homeless), await there(homeless)], [false, false]);
    }

    // One session log that can't be read takes no session out of the untracked ones, and none in.
    {
      const { bumpContentGeneration } = await import("../lib/content-watch");
      const broken = path.join(workspace, "content", "missions", "general", "sessions", "2026-12-14-broken");
      const file = path.join(broken, "summary.md");
      const read = async () => {
        bumpContentGeneration(); // the logs were read a moment ago
        return (await untrackedSessions()).map((s) => s.sessionId).sort();
      };
      fs.mkdirSync(broken);
      const whole = await read();
      assert.ok(whole.includes(ID.onlyA), "there are sessions to keep");
      // A folder where the file should be fails on every system.
      fs.mkdirSync(file);
      assert.deepEqual(await read(), whole, "damaged");
      fs.rmdirSync(file);
      fs.writeFileSync(file, `---\nsession_id: ${ID.onlyA}\n---\n# Logged\n`);
      fs.chmodSync(file, 0);
      let open = true;
      try { fs.readFileSync(file); } catch { open = false; }
      if (!open) assert.deepEqual(await read(), whole, "not allowed");
      fs.rmSync(broken, { recursive: true });
    }

    console.log("session data: extra Claude and Codex homes passed");
  } finally {
    const { closeContentWatchers } = await import("../lib/content-watch");
    closeContentWatchers();
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const dir of [workspace, claudeA, claudeB, codexA, codexB]) fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
