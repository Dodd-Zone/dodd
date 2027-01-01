// @selftest react-server
// Self-test: the first steps on Overview (lib/data/first-steps.ts), over a made-up workspace and made-up homes of the agents.
//   - they are there while nothing is, and gone with the first content of any kind or a second project;
//   - an agent counts as connected when its settings lead to this workspace, and what can't be read is not called done;
//   - with the MCP server switched off no command is given, and only a stdio entry counts as connected;
//   - reading them writes nothing.
// Run: node --conditions=react-server --import tsx scripts/first-steps.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-first-steps-")));
const ws = path.join(root, "my ws"), home = path.join(root, "home");
fs.mkdirSync(home);
Object.assign(process.env, { DODD_HOME: ws, HOME: home, USERPROFILE: home });
for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "AGY_HOME", "ANTIGRAVITY_HOME", "GEMINI_HOME", "DODD_MCP_PORT", "DODD_MCP_PORT_FOR", "DODD_MCP_HTTP", "DODD_OFF_FOR_WEB", "PORT"]) delete process.env[key];
after(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string | object) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof text === "string" ? text : JSON.stringify(text)); };
const inWs = (rel: string, text = "x\n") => put(path.join(ws, rel), text);
const SETTINGS = "content/tasks/settings.yaml";
inWs("dodd.config.yaml", "moduleRoots: []\n");

test("they go away with the first content", async () => {
  const { readFirstSteps } = await import("../lib/data/first-steps");
  assert.equal(readFirstSteps()?.project, null, "without a content folder");
  inWs("content/missions/general/README.md");
  inWs("content/ops-runs/backup/2026-12/2026-12-30-backup.md");
  inWs("content/.gitattributes");
  const files = () => fs.readdirSync(root, { recursive: true }).sort();
  const before = files();
  assert.ok(readFirstSteps(), "what setup and the jobs write is no content");
  assert.deepEqual(files(), before, "nothing is written");
  for (const rel of ["content/tasks/T-0001-first.md", "content/missions/general/sessions/2026-12-30-one/summary.md", "content/missions/2026-12-30-one/README.md", "content/inbox/note.md", "content/roadmaps/one.md", "content/projects/sample/notes.md", "content/.trash/tasks/T-0001-first.md"]) {
    inWs(rel);
    assert.equal(readFirstSteps(), null, rel);
    fs.rmSync(path.join(ws, rel));
    assert.ok(readFirstSteps(), `without ${rel}`);
  }
  inWs(SETTINGS, "projects:\n  - { key: ONE, name: Sample ledger }\n");
  assert.equal(readFirstSteps()?.project, "Sample ledger");
  inWs(SETTINGS, "projects:\n  - { key: ONE, name: Sample ledger }\n  - { key: TWO, name: Another }\n");
  assert.equal(readFirstSteps(), null, "two projects");
  inWs(SETTINGS, "projects: [\n");
  assert.equal(readFirstSteps(), null, "settings that can't be read");
  fs.rmSync(path.join(ws, SETTINGS));
  inWs("content/projects/one/project.yaml", "version: 1\nkey: ONE\nname: Sample ledger\npurpose: Made up\nstatus: active\n");
  assert.equal(readFirstSteps()?.project, "Sample ledger", "a project by its own file");
  fs.rmSync(path.join(ws, "content/projects"), { recursive: true });
});

test("which agent is connected", async () => {
  const { readFirstSteps } = await import("../lib/data/first-steps");
  const agent = () => readFirstSteps()!.agent;
  assert.equal(agent().connected, false);
  assert.match(agent().command!, /^node ".+dodd\.mjs" sync claude-code --ws ".+my ws"$/, "from a clone, by its script");
  const claude = path.join(home, ".claude.json"), codex = path.join(home, ".codex", "config.toml"), antigravity = path.join(home, ".gemini", "config", "plugins", "dodd", "mcp_config.json");
  const http = (port: number, url = `http://127.0.0.1:${port}/mcp/made-up`) => ({ mcpServers: { dodd: { url } } });

  put(codex, "[mcp_servers.other]\nurl = \"http://127.0.0.1:1/x\"\n");
  assert.equal(agent().connected, false, "another server is not Dodd");
  assert.match(agent().command!, / sync codex /, "the agent that is on this computer");
  put(codex, "[mcp_servers.dodd]\nurl = \"http://127.0.0.1:38474/mcp/codex\"\n");
  assert.equal(agent().connected, true, "Codex");
  put(codex, "[mcp_servers.dodd]\ncommand = \"node\"\n\n[mcp_servers.dodd.env]\nDODD_HOME = \"/another/ws\"\n");
  assert.equal(agent().connected, false, "another workspace, by its folder");
  fs.rmSync(path.join(home, ".codex"), { recursive: true });

  put(antigravity, http(38474));
  assert.equal(agent().connected, true, "Antigravity");
  fs.rmSync(path.join(home, ".gemini"), { recursive: true });

  for (const [what, file, connected] of [
    ["Claude Code", http(38474), true], ["another workspace, by its port", http(40002), false], ["an address elsewhere", http(0, "https://example.com:38474/mcp"), false],
    ["the older form", { mcpServers: { dodd: { command: "node", env: { DODD_HOME: ws } } } }, true],
    ["only for this workspace", { projects: { [ws]: http(38474) } }, true], ["only for another folder", { projects: { [root]: http(38474) } }, false],
    ["a damaged file", "{", null], ["no object", "null", null],
  ] as const) {
    put(claude, file);
    assert.equal(agent().connected, connected, what);
  }
  put(codex, "[mcp_servers.dodd]\nurl = \"http://127.0.0.1:38474/mcp/codex\"\n");
  assert.equal(agent().connected, true, "one that is connected is enough, though another can't be read");
});

test("a moved dashboard's command names its MCP port", async () => {
  const { readFirstSteps } = await import("../lib/data/first-steps");
  process.env.DODD_MCP_PORT = "40002";
  try {
    assert.match(readFirstSteps()!.agent.command!, / --ws ".+my ws" --mcp-port 40002$/);
  } finally {
    delete process.env.DODD_MCP_PORT;
  }
  assert.doesNotMatch(readFirstSteps()!.agent.command!, /--mcp-port/, "the default port is not named");
});

test("not ticked where it can't work", async () => {
  const { readFirstSteps } = await import("../lib/data/first-steps");
  const claude = path.join(home, ".claude.json"), codex = path.join(home, ".codex", "config.toml");
  const connected = () => readFirstSteps()!.agent.connected;
  const url = (port: number) => ({ dodd: { url: `http://127.0.0.1:${port}/mcp/made-up` } });
  fs.rmSync(path.join(home, ".gemini"), { recursive: true, force: true });
  put(codex, "[mcp_servers.dodd]\nurl = \"http://127.0.0.1:38474/mcp/codex\"\nenabled = false\n");
  put(claude, { mcpServers: url(38474), projects: { [ws]: { disabledMcpServers: ["dodd"] } } });
  assert.equal(connected(), false, "switched off in both");
  put(claude, { mcpServers: url(38474), projects: { [ws]: { mcpServers: url(40002) } } });
  assert.equal(connected(), false, "the workspace's own entry wins");
  for (const port of ["38472", "abc"]) {
    process.env.DODD_MCP_PORT = port;
    try {
      assert.equal(readFirstSteps(), null, `no MCP server with DODD_MCP_PORT=${port}`);
    } finally {
      delete process.env.DODD_MCP_PORT;
    }
  }
});

test("the MCP server switched off", async () => {
  const { readFirstSteps } = await import("../lib/data/first-steps");
  const claude = path.join(home, ".claude.json");
  const agent = () => readFirstSteps()!.agent;
  const url = { mcpServers: { dodd: { url: "http://127.0.0.1:38474/mcp/made-up" } } };
  fs.rmSync(path.join(home, ".codex"), { recursive: true, force: true });
  put(claude, url);
  assert.equal(agent().connected, true);
  process.env.DODD_MCP_HTTP = "0";
  try {
    assert.deepEqual(agent(), { connected: false, command: null }, "an entry for the server is not a connection");
    put(claude, { mcpServers: { dodd: { command: "node", env: { DODD_HOME: ws } } } });
    assert.deepEqual(agent(), { connected: true, command: null }, "a stdio entry starts its own server");
    put(claude, "{");
    assert.deepEqual(agent(), { connected: null, command: null }, "settings that can't be read are not called done");
    put(claude, url);
    process.env.DODD_OFF_FOR_WEB = "DODD_SCHEDULER";
    assert.equal(agent().command, null, "the list doesn't name the server: the owner switched it off");
    // A supervised start with the server: DODD_MCP_HTTP=0 for the dashboard alone, and named in the list.
    process.env.DODD_OFF_FOR_WEB = "DODD_SCHEDULER,DODD_MCP_HTTP";
    assert.equal(agent().connected, true, "run by the supervisor");
    assert.match(agent().command!, / sync claude-code /);
  } finally {
    delete process.env.DODD_MCP_HTTP;
    delete process.env.DODD_OFF_FOR_WEB;
  }
});
