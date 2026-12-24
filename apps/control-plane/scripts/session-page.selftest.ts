// @selftest react-server
// Self-test: what the open session shows (lib/pages/session.ts, lib/pages/session-entries.ts), over made-up homes (e2e/fixtures/sessions.mjs).
//   - what was said and done, in order: who wrote it, the calls between two answers, and a subagent at the place where it was started;
//   - the times in the workspace's day, and links that keep the filters of the list;
//   - what the session belongs to, from the task, the session log and the roadmap that name it;
//   - a session without a transcript is missing; each source that can't be read is named, without a path, and the rest stays.
// In a browser: e2e/specs/43-session.spec.mjs. Run: node --conditions=react-server --import tsx scripts/session-page.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire, registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import { mock, test } from "node:test";
import type { TranscriptEntry } from "@dodd/ui";
import { AGENTS, claudeId, codexId, files, OWN, RETRY, REVIEWER, ROADMAP, SUBAGENT, SUBAGENTS, writeClaude, writeCodex, writeSessions } from "../e2e/fixtures/sessions.mjs";
import type { SessionMessage } from "../lib/types";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-page-")));
const ws = path.join(root, "ws");
const homes = path.join(root, "homes");
for (const name of ["AGY_HOME", "ANTIGRAVITY_HOME"]) process.env[name] = path.join(homes, name);
for (const name of ["DODD_ACTOR", "DODD_WORKSPACE"]) delete process.env[name];
Object.assign(process.env, { DODD_HOME: ws, DODD_SCHEDULER: "0" }, writeSessions(ws, homes));
process.on("exit", () => {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch (err) {
    if (process.platform !== "win32") throw err; // Windows keeps a watched folder until the process has ended
  }
});

/** The transcript of a Codex session: its name begins with the time. */
const codexFile = (id: string) => {
  const { codexHome } = files(homes);
  return path.join(codexHome, (fs.readdirSync(codexHome, { recursive: true }) as string[]).find((name) => name.endsWith(`${id}.jsonl`))!);
};

/** One line for each entry: who, and how it begins. */
const told = (entries: readonly TranscriptEntry[]) => entries.map((e) => {
  if (e.kind === "message") return `${e.name ?? e.from}: ${e.text!.slice(0, 24)}`;
  if (e.kind === "tools") return `tools: ${e.calls.map((c) => (c.state === "done" ? c.name : `${c.name} ${c.state}`)).join(", ")}`;
  return e.kind === "event" ? `${e.status}: ${e.text}` : `gap: ${e.count}`;
});

test("the open session", async (t) => {
  // As in sessions-page.selftest.ts: plain Node would load the browser's part of next/navigation.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const { loadSession } = await import("../lib/pages/session");
  const { forgetSessions, loadSessionList } = await import("../lib/data/session-list");
  const { getJobsService } = await import("../lib/jobs");
  const { closeContentWatchers } = await import("../lib/content-watch");
  const { drawnEntries, entriesOf, wordsIn } = await import("../lib/pages/session-entries");
  /** Reads the files, not what the list kept of them. */
  const load = (id: string) => {
    forgetSessions();
    return loadSession(id);
  };
  const names = (view: Awaited<ReturnType<typeof load>>) => view.partial?.map((p) => p.name) ?? [];

  await t.test("what was said and done, and what it belongs to", async () => {
    const s = await load(RETRY);
    assert.deepEqual([s.error, s.partial, s.missing], [undefined, [], undefined]);
    assert.deepEqual([s.id, s.title, s.where, s.tool, s.folder, s.live, s.outcome], [RETRY, OWN[0], "claude-code", "claude", "atlas-api", true, null]);
    assert.match(s.model!, /sonnet/i);
    assert.ok(s.tokens! > 0);
    assert.deepEqual([s.project, s.task, s.mission, s.roadmaps, s.parent], ["ATLAS", { id: "T-0001", key: "ATLAS-142" }, { slug: "payouts-reliability", title: "Payouts reliability" }, [{ slug: "payments-2027", title: "Payments 2027" }], null]);
    assert.match(s.log!, /payouts-reliability\/sessions\/2026-12-22-retry\/summary\.md$/);
    assert.deepEqual(told(s.entries), [
      `me: ${OWN[0].slice(0, 24)}`, "agent: I'll look at the retry c", "tools: Read, Read, Grep", `done: Subagent: ${SUBAGENTS[0]}`, "agent: The worker hits a hard r",
      "me: Keep the same key on a t", "tools: Bash failed, Bash refused", "agent: The key is now made once", `running: Subagent: ${SUBAGENTS[1]}`, "me: Do the tests pass?", "tools: Bash", "agent: Yes, all 18 of them. The",
    ]);
    const [, failed] = s.entries.filter((e) => e.kind === "tools");
    assert.match(failed.calls[0].result!, /^1 of 18 tests failed/);
    assert.deepEqual(s.entries.flatMap((e) => (e.kind === "tools" ? [e.label] : [])), ["Ran 3 tools: read 2 files, searched", "Ran 2 tools: ran 1 command", undefined], "the refused command did not run, and one call says itself what it was");
    assert.equal(new Set(s.entries.map((e) => e.id)).size, s.entries.length, "each has a name of its own");
    const again = await load(RETRY);
    assert.deepEqual(again.entries, s.entries, "and keeps it");
    assert.ok(!JSON.stringify(s).includes(path.basename(root)), "no path");
  });

  await t.test("a subagent, a job and what another agent wrote", async () => {
    const scan = await load(SUBAGENT);
    assert.deepEqual([scan.title, scan.outcome, scan.live, scan.parent], [SUBAGENTS[0], "done", false, { id: RETRY, title: OWN[0] }]);
    assert.equal(told(scan.entries)[0], "Main agent: Read the log of Bank B");
    const review = await load(REVIEWER);
    assert.equal(told(review.entries)[0], `Another agent: ${AGENTS[1].slice(0, 24)}`, "without the note of T3 Code");
    const job = await load(`job:${claudeId(8)}`);
    assert.deepEqual([job.where, job.title], ["job", AGENTS[0]]);
    assert.match(told(job.entries)[0], /^Job: /);
    const codex = await load(`codex:${codexId(2)}`);
    assert.deepEqual([codex.tool, codex.folder, codex.live], ["codex", "helix", false]);
    assert.match(codex.model!, /gpt-5\.6/);
    assert.equal(told(codex.entries).filter((line) => line.includes("Subagent: ")).length, 1);
    const older = await load(`claude-code:${claudeId(2)}`);
    assert.equal(older.id, `t3:${claudeId(2)}`, "an older link doesn't know where it ran");
  });

  await t.test("one session has one title, also where the list reads only its beginning", async () => {
    const id = claudeId(21);
    writeClaude(homes, id, ["Move the ledger export to the new bucket", "It is moved. ".repeat(9000), "Now write down for everybody who reads the export where the old bucket was and when it goes away"], { ago: 60_000, talk: true });
    const s = await load(`claude-code:${id}`);
    const row = (await loadSessionList({ by: "all" })).rows.find((r) => r.id === s.id);
    fs.rmSync(path.join(path.dirname(files(homes).retry), `${id}.jsonl`));
    assert.deepEqual([s.title, row?.title], ["Move the ledger export to the new bucket", "Move the ledger export to the new bucket"]);
  });

  await t.test("a subagent that another subagent started knows it", async () => {
    writeCodex(homes, codexId(4), ["Read the kernel's limits", "They are the defaults, too."], { ago: 3 * 86_400_000 + 700_000, minutes: 4, parent: codexId(3) });
    const [below, above] = [await load(`codex:${codexId(4)}`), await load(`codex:${codexId(3)}`)];
    assert.equal(below.parent?.id, `codex:${codexId(3)}`);
    assert.equal(below.parent?.title, above.title);
    assert.notEqual(above.title, "Untitled session");
    assert.equal(below.outcome, "done");
  });

  await t.test("a long session leaves out its middle and says how much", async () => {
    const id = claudeId(20);
    writeClaude(homes, id, ["A long one", ...Array.from({ length: 700 }, (_, i) => `Part ${i + 1} is done.`)], { ago: 60_000, minutes: 600, talk: true });
    const { entries } = await load(`claude-code:${id}`);
    const gap = entries.find((e) => e.kind === "gap")!;
    assert.equal(entries.length - 1 + gap.count, 701);
    // One question with thousands of steps, and what the reader left out itself counts in.
    const steps = Array.from({ length: 3000 }, (_, i) => [{ type: "text", text: `Step ${i}`, timestamp: null }, { type: "tools", calls: { Read: 1 }, list: [] }]).flat();
    const long = (before: SessionMessage[]) => entriesOf([...before, { role: "assistant", timestamp: null, parts: steps } as unknown as SessionMessage], [], "me");
    const one = { role: "user", text: "One", timestamp: null } as SessionMessage;
    for (const [before, said] of [[[one], 3001], [[one, { role: "gap", omitted: 5 } as SessionMessage], 3006]] as [SessionMessage[], number][]) {
      const drawn = long(before);
      const gaps = drawn.filter((e) => e.kind === "gap");
      assert.ok(drawn.length <= 1001 && gaps.length === 1);
      assert.equal(gaps[0].count + drawn.filter((e) => e.kind === "message").length, said);
      assert.equal(told(drawn)[0], "me: One");
      assert.equal(told(drawn.slice(-2))[0], "agent: Step 2999");
    }
    fs.rmSync(path.join(path.dirname(files(homes).retry), `${id}.jsonl`));
  });

  await t.test("the entries", () => {
    const user = (text: string, timestamp: string | null = null): SessionMessage => ({ role: "user", text, timestamp }) as SessionMessage;
    const note = (by: string, text: string) => user(`[T3 Code: ${by}, not the user.]\n\n${text}`);
    assert.deepEqual(told(entriesOf([user("One"), note("the agent in T3 thread \"0a1b\" sent this message", "Two"), note("scheduled task \"x\" sent this message", "Three"), note("the agent in T3 thread \"Fix [bank] payouts\" sent this message", "Four")], [], "me")), ["me: One", "Another agent: Two", "Schedule: Three", "Another agent: Four"]);
    assert.deepEqual(told(entriesOf([user("One"), user("Two")], [], "agent")), ["Another agent: One", "me: Two"], "an agent began it, the owner went on");
    assert.deepEqual(told(entriesOf([user("One"), user("Two")], [], "parent")), ["Main agent: One", "Main agent: Two"]);
    assert.deepEqual(told(entriesOf([{ role: "event", kind: "interrupted", timestamp: null } as SessionMessage, { role: "compact", timestamp: null } as SessionMessage], [], "me")), ["skipped: The agent was stopped", "todo: What was said before was summed up for the agent"]);
    const tools = entriesOf([{ role: "assistant", timestamp: null, parts: [{ type: "tools", calls: { mcp__dodd__task_get: 102 }, list: [{ name: "mcp__dodd__task_get", input: "T-0001" }] }] } as unknown as SessionMessage], [], "me");
    assert.deepEqual(tools.map((e) => e.kind === "tools" && [e.calls[0].name, e.omitted]), [["task_get", 101]]);
    /** The line of these calls: name, input and what became of it, and how many more there were. */
    const line = (calls: [string, string, ("failed" | "refused")?][], more: Record<string, number> = {}) => {
      const counts: Record<string, number> = Object.assign(Object.create(null), more);
      for (const [name] of calls) counts[name] = (counts[name] ?? 0) + 1;
      const [e] = entriesOf([{ role: "assistant", timestamp: null, parts: [{ type: "tools", calls: counts, list: calls.map(([name, input, end]) => ({ name, input, error: Boolean(end), blocked: end === "refused" })) }] } as unknown as SessionMessage], [], "me");
      return e!.kind === "tools" ? e!.label : null;
    };
    assert.equal(line([["Read", "a.ts"], ["Read", "a.ts"], ["Edit", "a.ts"], ["Write", "b.ts"]]), "Ran 4 tools: read 1 file, changed 2 files", "a file that was read twice is one");
    assert.equal(line([["Read", "a.ts"], ["Grep", "x"]], { Read: 120, Grep: 3 }), "Ran 125 tools: read files, searched", "no number where not every call is known");
    assert.equal(line([["Edit", "a.ts", "refused"], ["Bash", "ls", "refused"]]), "Tried 2 tools", "what was refused did nothing");
    assert.equal(line([["Edit", "a.ts", "refused"], ["Edit", "b.ts", "refused"]], { Edit: 100 }), "Ran 102 tools: changed files", "not every call is listed");
    assert.equal(line([["Write", "a.ts", "failed"], ["Edit", "b.ts", "failed"], ["Read", "c.ts"], ["Read", "d.ts", "failed"], ["Grep", "x", "refused"]]), "Ran 5 tools: read 1 file", "nor is a change that failed one");
    assert.equal(line([["Bash", "npm test", "failed"], ["Bash", "git push", "refused"]]), "Ran 2 tools: ran 1 command", "a command that failed has run");
    assert.equal(line([["Bash", "ls", "refused"]], { Bash: 1, Read: 100 }), "Ran 102 tools: ran commands, read files");
    assert.equal(line([["Read", ""], ["Read", "a.ts"]]), "Ran 2 tools: read files", "nor where one doesn't say which");
    assert.equal(line([["exec_command", "ls"], ["apply_patch", "x"], ["apply_patch", "y"], ["constructor", ""]]), "Ran 4 tools: ran 1 command, changed files, used constructor");
    assert.equal(line([["mcp__dodd__task_get", "T-0001"], ["mcp__dodd__task_get", "T-0002"]]), "Ran 2 tools: used task_get 2 times");
    const sub = { id: "claude-code:agent-1", title: "Scan", status: "done" as const };
    assert.deepEqual(told(entriesOf([user("One", "2026-12-22T10:00:00Z"), user("Two", "2026-12-22T11:00:00Z")], [{ ...sub, startedAt: "2026-12-22T10:30:00Z" }, { ...sub, title: "No time", startedAt: null }], "me")), ["me: One", "done: Subagent: Scan", "me: Two", "done: Subagent: No time"]);
  });

  await t.test("the times and links of the page", () => {
    const entries: TranscriptEntry[] = [
      { kind: "message", from: "me", time: "2026-12-21T22:30:00Z", text: "One" }, { kind: "event", text: "Subagent: Scan", href: "claude-code:agent-1" },
      { kind: "tools", calls: [] }, { kind: "message", from: "agent", time: "2026-12-21T23:10:00Z", text: "Two" }, { kind: "message", from: "me", time: null, text: "Three" },
    ];
    const drawn = drawnEntries(entries, { timeZone: "Europe/Berlin", now: "2026-12-22T14:00:00Z", href: (id) => `/sessions?by=all&session=${id}` });
    assert.deepEqual(drawn.map((e) => ("time" in e ? e.time : null)), ["23:30", null, null, "22 Dec, 00:10", ""], "another day is named where it begins");
    assert.equal("href" in drawn[1] && drawn[1].href, "/sessions?by=all&session=claude-code:agent-1");
  });

  await t.test("what the list was searched for is searched here", () => {
    const entries: TranscriptEntry[] = [{ kind: "message", from: "me", text: "The bank closes the socket" }];
    assert.deepEqual(["the bank", "socket bank", "nothing here", ""].map((words) => wordsIn(entries, words)), ["the bank", "socket", "nothing here", ""]);
  });

  await t.test("a session that has no transcript is missing", async () => {
    for (const id of [`claude-code:${claudeId(999)}`, `codex:${codexId(999)}`, "claude-code:agent-0", "nonsense", ""]) {
      const s = await load(id);
      assert.deepEqual([s.missing, s.error], [true, undefined], id);
    }
  });

  await t.test("each source that can't be read is named", async () => {
    const at = (rel: string) => path.join(ws, "content", rel);
    /** What the open session says while `file` holds `text`. */
    const damaged = async (file: string, text: string, id = RETRY) => {
      const was = fs.readFileSync(file);
      fs.writeFileSync(file, text);
      try {
        const s = await load(id);
        assert.ok(!JSON.stringify([s.error, s.partial]).includes(path.basename(root)), "no path");
        return s;
      } finally {
        fs.writeFileSync(file, was);
      }
    };
    // A folder stands where a file should be: that fails on every system.
    const blocked = async (file: string, id = RETRY) => {
      if (fs.existsSync(file)) fs.renameSync(file, `${file}-away`);
      fs.mkdirSync(file, { recursive: true });
      try {
        return await load(id);
      } finally {
        fs.rmSync(file, { recursive: true });
        if (fs.existsSync(`${file}-away`)) fs.renameSync(`${file}-away`, file);
      }
    };
    const broken = at("missions/payouts-reliability/sessions/2026-12-20-broken/summary.md");
    const [log, whole] = [await blocked(broken, `claude-code:${claudeId(4)}`), await blocked(broken)];
    fs.rmdirSync(path.dirname(broken));
    assert.deepEqual([names(log), log.title, log.task?.key], [["Session logs"], OWN[5], "PULSE-088"], "its task stays");
    assert.deepEqual([names(whole), whole.mission?.slug], [[], "payouts-reliability"], "one whose own log was read misses nothing");
    const file = at("tasks/T-0900-broken.md");
    fs.writeFileSync(file, "---\ntitle: [\n---\n");
    const [task, own] = [await load(`codex:${codexId(1)}`), await load(RETRY)];
    fs.rmSync(file);
    assert.deepEqual([names(task), task.task, names(own)], [["Tasks"], null, []]);
    // The folder of the tasks, and the history of the job runs: what was said has nothing to do with either.
    // On Linux, Node's watcher of a whole tree throws by itself when a file takes the place of a folder in it, so it is closed before each change.
    closeContentWatchers();
    fs.renameSync(at("tasks"), at("tasks-away"));
    fs.writeFileSync(at("tasks"), "");
    const noTasks = await load(RETRY);
    const listed = await loadSessionList({ by: "all" });
    closeContentWatchers();
    fs.rmSync(at("tasks"));
    fs.renameSync(at("tasks-away"), at("tasks"));
    assert.deepEqual([noTasks.error, names(noTasks), noTasks.task, noTasks.mission?.slug], [undefined, ["Tasks"], null, "payouts-reliability"]);
    assert.ok(noTasks.entries.length > 5);
    assert.deepEqual([listed.rows.length, listed.sources.map((s) => s.where)], [10, ["tasks"]], "the list keeps its rows");
    const noRuns = mock.method(getJobsService().store, "runsBySession", () => { throw new Error(`cannot open ${root}`); });
    const [run, scan] = [await load(`job:${claudeId(8)}`), await load(SUBAGENT)];
    noRuns.mock.restore();
    assert.deepEqual([run.error, names(run), run.title, names(scan)], [undefined, ["Jobs"], AGENTS[0], []]);
    assert.ok(!JSON.stringify(run.partial).includes(path.basename(root)), "no path");
    const mission = await damaged(at("missions/payouts-reliability/README.md"), "---\ntitle: [\n---\n");
    assert.deepEqual([names(mission), mission.mission], [["content/missions/payouts-reliability/README.md"], { slug: "payouts-reliability", title: "payouts-reliability" }]);
    const roadmap = await damaged(path.join(ROADMAP(ws), "streams", "retries.yaml"), "phases: [\n");
    assert.deepEqual([names(roadmap), roadmap.roadmaps], [["Roadmaps"], []]);
    assert.ok(roadmap.entries.length > 5, "what was said is there all the same");

    const { retry } = files(homes);
    const subagents = path.join(retry.replace(/\.jsonl$/, ""), "subagents");
    fs.renameSync(subagents, `${subagents}-away`);
    fs.writeFileSync(subagents, "");
    const alone = await load(RETRY);
    fs.rmSync(subagents);
    fs.renameSync(`${subagents}-away`, subagents);
    assert.deepEqual([names(alone), told(alone.entries).some((line) => line.includes("Subagent"))], [["Other sessions"], false]);

    // A damaged file of a subagent, and of the session that started it.
    for (const [file, id] of [[codexFile(codexId(3)), `codex:${codexId(2)}`], [codexFile(codexId(2)), `codex:${codexId(3)}`]] as const) {
      const s = await damaged(file, "not json\n", id);
      assert.deepEqual([s.error, names(s)], [undefined, ["Other sessions"]]);
    }

    // A session that is not found is missing only when every folder was read.
    const { codexHome } = files(homes);
    fs.renameSync(codexHome, `${codexHome}-away`);
    fs.writeFileSync(codexHome, "");
    const [lost, other] = [await load(`codex:${codexId(2)}`), await load(RETRY)];
    fs.rmSync(codexHome);
    fs.renameSync(`${codexHome}-away`, codexHome);
    assert.deepEqual([lost.missing, lost.error?.reason], [undefined, "Not every folder of sessions can be read, and it may lie in one of them"]);
    assert.deepEqual(names(other), [], "that is nothing for a session of another tool");
  });

  await t.test("a transcript that this user may not open is no missing one", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async () => {
    const { retry } = files(homes);
    // Read before, it is only read again once it was written to.
    fs.utimesSync(retry, new Date(), new Date());
    fs.chmodSync(retry, 0);
    const s = await load(RETRY);
    fs.chmodSync(retry, 0o644);
    assert.deepEqual([s.missing, s.error?.reason], [undefined, "Its transcript can't be read"]);
    closeContentWatchers();
    const content = path.join(ws, "content");
    fs.chmodSync(content, 0o444);
    const shut = await load(RETRY);
    fs.chmodSync(content, 0o755);
    assert.ok(["Tasks", "Session logs"].every((name) => names(shut).includes(name)), String(names(shut)));
    assert.ok(shut.entries.length > 5);
  });

  await t.test("a run of many calls shows each that failed", async () => {
    const { capTimeline, intoRun } = createRequire(import.meta.url)("./sessions-shared.cjs");
    const run: { type: string; calls: object; list?: { name: string; error?: boolean }[] } = { type: "tools", calls: { Read: 160 } };
    for (let i = 0; i < 160; i += 1) intoRun(run, { name: "Read", input: String(i) });
    run.list![149].error = true;
    const [e] = entriesOf(capTimeline([{ role: "assistant", timestamp: null, parts: [run] }]), [], "me");
    assert.ok(e.kind === "tools");
    assert.deepEqual([e.calls.length, e.omitted, e.calls.at(-1)!.state, e.calls.at(-1)!.input], [101, 59, "failed", "149"]);
  });
});
