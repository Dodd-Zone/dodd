// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

const timestamp = "2026-12-06T00:00:00.000Z";
const prompt = "Why does the fixture worker keep timing out on staging today";

function writeTranscript(file: string, ...records: object[]) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
}

async function main() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-scope-"));
  const native = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-native-"));
  const old = {
    DODD_HOME: process.env.DODD_HOME,
    DODD_SESSION_SOURCE: process.env.DODD_SESSION_SOURCE,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    CODEX_HOME: process.env.CODEX_HOME,
    AGY_HOME: process.env.AGY_HOME,
  };

  process.env.DODD_HOME = workspace;
  process.env.DODD_SESSION_SOURCE = "workspace";
  process.env.CLAUDE_CONFIG_DIR = native;
  process.env.CODEX_HOME = path.join(native, "codex");
  process.env.AGY_HOME = path.join(native, "gemini");

  try {
    const workspaceProjects = path.join(workspace, ".dodd", "provider-homes", "claude", "projects", "C--fixture");
    const nativeProjects = path.join(native, "projects", "C--native");
    fs.mkdirSync(workspaceProjects, { recursive: true });
    fs.mkdirSync(nativeProjects, { recursive: true });
    const fixtureId = "c1aude00-0000-4000-8000-000000000021";
    const nativeId = "c1aude00-0000-4000-8000-000000000022";
    const row = (id: string, cwd: string) => JSON.stringify({ type: "user", sessionId: id, cwd, timestamp: "2026-12-06T00:00:00.000Z", message: { role: "user", content: "Why does the fixture worker keep timing out on staging today" } });
    fs.writeFileSync(path.join(workspaceProjects, fixtureId + ".jsonl"), row(fixtureId, workspace));
    fs.writeFileSync(path.join(nativeProjects, nativeId + ".jsonl"), row(nativeId, native));

    const { GET } = await import("../app/api/sessions/route");
    const get = (query = "") => GET(new Request("http://localhost/api/sessions" + query));
    const ids = async (query = "") => (await (await get(query)).json() as Array<{ sessionId: string }>).map((row) => row.sessionId);
    assert.deepEqual(await ids(), [fixtureId], "workspace mode reads only its native-format fixture");
    assert.deepEqual(await (await get("?agent=codex")).json(), []);
    assert.deepEqual(await (await get("?agent=antigravity")).json(), []);
    assert.equal((await get("?detail=" + nativeId)).status, 404);
    const providerFixtures = [
      { agent: "codex", hostHome: path.join(native, "codex"), localId: "01a0aaaa-0000-7000-8000-000000000001", fixtureId: "01a0aaaa-0000-7000-8000-000000000002" },
      { agent: "antigravity", hostHome: path.join(native, "gemini"), localId: "a6170000-0000-4000-8000-000000000001", fixtureId: "a6170000-0000-4000-8000-000000000002" },
    ];
    for (const { agent, hostHome, localId, fixtureId } of providerFixtures) {
      const workspaceHome = path.join(workspace, ".dodd", "provider-homes", agent);
      for (const [home, id] of [[hostHome, localId], [workspaceHome, fixtureId]]) {
        if (agent === "codex") {
          writeTranscript(path.join(home, "sessions", "2026", "12", "06", "rollout-2026-12-06T00-00-00-" + id + ".jsonl"),
            { type: "session_meta", timestamp, payload: { id, cwd: workspace, timestamp, originator: "codex-tui", source: "cli" } },
            { type: "response_item", timestamp, payload: { type: "message", role: "user", content: [{ type: "input_text", text: prompt }] } });
        } else {
          writeTranscript(path.join(home, "antigravity", "brain", id, ".system_generated", "logs", "transcript.jsonl"),
            { step_index: 1, type: "USER_INPUT", source: "USER_EXPLICIT", status: "DONE", created_at: timestamp, content: "<USER_REQUEST>" + prompt + "</USER_REQUEST>" },
            { step_index: 2, type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", created_at: timestamp, content: "Inspecting the worker logs." });
        }
      }
      const query = "?agent=" + agent;
      assert.deepEqual(await ids(query + "&all=true"), [fixtureId]);
      assert.equal((await get(query + "&detail=" + localId)).status, 404);
      assert.equal((await (await get(query + "&detail=" + fixtureId)).json()).sessionId, fixtureId);
    }
    const unreadableId = "c1aude00-0000-4000-8000-000000000023";
    fs.writeFileSync(path.join(workspaceProjects, unreadableId + ".jsonl"), "invalid transcript record");
    assert.equal((await get("?detail=" + unreadableId)).status, 500, "an unreadable transcript is not a missing transcript");

    delete process.env.DODD_SESSION_SOURCE;
    assert.deepEqual(await ids(), [nativeId], "local mode uses the configured native home");
    for (const { agent, localId } of providerFixtures) {
      const query = "?agent=" + agent;
      assert.deepEqual(await ids(query + "&all=true"), [localId]);
      assert.equal((await (await get(query + "&detail=" + localId)).json()).sessionId, localId);
    }
    if (process.platform !== "win32") {
      // Two slashes at the beginning say that a folder is on another computer. On Linux and macOS this one is here, so a look finds it.
      const cwd = "/" + path.join(workspace, "share");
      const write = {
        antigravity: (id: string) => writeTranscript(path.join(native, "gemini", "antigravity", "brain", id, ".system_generated", "logs", "transcript.jsonl"),
          { type: "USER_INPUT", created_at: timestamp, content: "Look at @[" + cwd + "]" }),
        codex: (id: string) => writeTranscript(path.join(native, "codex", "sessions", "2026", "12", "06", "rollout-2026-12-06T00-00-00-" + id + ".jsonl"),
          { type: "session_meta", timestamp, payload: { id, cwd, timestamp, originator: "codex-tui", source: "cli" } },
          { type: "response_item", timestamp, payload: { type: "message", role: "user", content: [{ type: "input_text", text: prompt }] } }),
        claude: (id: string) => fs.writeFileSync(path.join(nativeProjects, id + ".jsonl"), row(id, cwd)),
      };
      const opened = async (agent: string, id: string) => {
        const detail = await (await get("?agent=" + agent + "&detail=" + id)).json();
        return [detail.cwd, detail.cwdExists];
      };
      for (const [agent, id, looks] of [["antigravity", "a6170000-0000-4000-8000-000000000003", false], ["codex", "01a0aaaa-0000-7000-8000-000000000003", true], ["claude", "c1aude00-0000-4000-8000-000000000024", true]] as const) {
        fs.mkdirSync(cwd);
        write[agent](id);
        assert.deepEqual(await opened(agent, id), [cwd, looks], agent + ": only a folder that a text names is not looked up");
        assert.deepEqual(await opened(agent, id), [cwd, looks], agent + ": the same from the cache");
        fs.rmdirSync(cwd);
        assert.deepEqual(await opened(agent, id), [cwd, false], agent + ": a folder that is gone is not there, also from the cache");
      }
    }
    {
      // A machine where the agent never ran has no transcript folder: no sessions, not an error.
      const empty = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-session-empty-"));
      const before = process.env.CLAUDE_CONFIG_DIR;
      process.env.CLAUDE_CONFIG_DIR = empty;
      try {
        assert.equal((await get()).status, 200, "a missing projects folder is not an error");
        assert.deepEqual(await ids(), []);
        assert.equal((await get("?detail=" + nativeId)).status, 404);
      } finally {
        process.env.CLAUDE_CONFIG_DIR = before;
        fs.rmSync(empty, { recursive: true, force: true });
      }
    }
    const stagingMarker = path.join(workspace, ".dodd", "staging.json");
    fs.writeFileSync(stagingMarker, "{}");
    assert.deepEqual(await ids(), [fixtureId], "staging mode does not reuse the cached local list");
    const existsSync = fs.existsSync;
    const projectsDir = path.dirname(workspaceProjects);
    const changeScopeDuringRead = mock.method(fs, "existsSync", (candidate) => {
      if (candidate === projectsDir && existsSync(stagingMarker)) fs.unlinkSync(stagingMarker);
      return existsSync(candidate);
    });
    try {
      assert.deepEqual(await ids("?limit=29"), [fixtureId], "a request keeps its resolved home through the reader launch");
    } finally {
      changeScopeDuringRead.mock.restore();
    }
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "instance: { kind: shared }");
    assert.deepEqual(await ids(), [fixtureId], "shared mode automatically uses workspace scope");
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "instance: { kind: shared }\njobs: invalid");
    assert.deepEqual(await ids(), [fixtureId], "an invalid configuration still isolates native sessions");
    console.log("session data: workspace-scoped native-home privacy passed");
  } finally {
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.rmSync(native, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
