// Pack-contributed MCP tools: the one dispatcher every transport uses. createDoddServer attaches it,
// so stdio, Streamable HTTP and the loopback bridge (which forwards to HTTP) share it.
//
// Discovery and authority are recomputed on every tools/list and every tools/call, never cached:
// the pack must be active in the gate, the tool active in its descriptor contract
// (@dodd/core-lib/pack-tools), and the tool must hold its own owner grant (decision Q36) bound to the
// pack's present version, installed artifact and workspace. A host action the handler declares (task.get)
// also needs the pack's current grant for it, whose scope the handler receives. A client that listed a
// tool earlier and calls it after a revoke, disable, removal or upgrade gets the same answer as for a
// tool that never existed. There is no list_changed push: a new or newly granted tool appears on the
// client's next tools/list (most clients list once per session, so reconnect).
//
// The handler runs in its own Node process per call (cwd = the pack), with a JSON request on stdin
// and a JSON reply on stdout, bounded in size and time. It runs with the local user's privileges:
// grants scope host actions, they do not sandbox pack code.

import type { ChildProcess } from "node:child_process";
import { spawn } from "@dodd/core-lib/child-process";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { isFileInside, moduleCandidates, moduleRootsOf, readCoreVersion } from "@dodd/core-lib/pack-commands";
import { listPackTools, validateToolArguments, type PackTool } from "@dodd/core-lib/pack-tools";
import { currentInstalledTaskGrant, currentInstalledToolGrant, installedTaskWorkspace } from "@dodd/tasks/installed-actions";
import { classifyPackFolder } from "@dodd/core-lib/pack-gate";
import { openInstalledTaskGrantStore } from "@dodd/tasks/installed-grants";

export const TOOL_CALL_PROTOCOL = "dodd.tool-call/1";
export const MAX_TOOL_OUTPUT_BYTES = 1024 * 1024;
const MAX_ARGUMENT_BYTES = 64 * 1024;
const EXIT_GRACE_MS = 250;

export interface PackToolHost {
  workspaceRoot: string;
  coreRoot: string;
}

type Handler = (request: any, extra: any) => unknown;
type Exposed = { tool: PackTool & { name: string; descriptor: NonNullable<PackTool["descriptor"]>; handlerFile: string }; projects: string[] };

/**
 * The tools exposable now, keyed by name, with each one's current granted scope. One gate pass per
 * request: listPackTools gives each active tool its pack's identity (the bytes it checked against a
 * lock, else hashed once per pack), and the grant file is read once. `only` (tools/call) limits the
 * identity and grant work to that name; an unknown name resolves nothing.
 */
function exposed(host: PackToolHost, reserved: Set<string>, only?: string): Map<string, Exposed> {
  const out = new Map<string, Exposed>();
  let listed: PackTool[];
  try {
    listed = listPackTools({ workspaceRoot: host.workspaceRoot, coreRoot: host.coreRoot, reserved, identity: true, only: only ?? null }).tools;
  } catch {
    return out;
  }
  const active = listed.filter((t) => t.state === "active" && t.name && t.descriptor && t.handlerFile && (only === undefined || t.name === only));
  if (!active.length) return out;
  const actionHost = {
    workspaceRoot: host.workspaceRoot,
    coreRoot: host.coreRoot,
    coreVersion: readCoreVersion(host.coreRoot) ?? "0.0.0",
    readCandidates: (root: string) => moduleCandidates(moduleRootsOf(root, host.coreRoot)),
  };
  const stored = (() => {
    try { return openInstalledTaskGrantStore(host.workspaceRoot).all(); }
    catch { return { tools: [], grants: [] }; }
  })();
  let workspace: string | null = null;
  try { workspace = installedTaskWorkspace(host.workspaceRoot).key; } catch { return out; }
  // The subject a grant must match, from this gate pass: null (no identity) grants nothing.
  const subjectOf = (t: PackTool) => t.artifact ? { packId: t.pack, version: t.version, artifact: t.artifact, workspace: workspace! } : null;
  const taskGrants = new Map<string, ReturnType<typeof currentInstalledTaskGrant>>();
  for (const t of active) {
    // Exposure: only the tool's own grant, never the pack's task.get grant.
    const toolGrant = () => stored.tools.find((g) => g.packId === t.pack && g.tool === t.name) ?? null;
    if (!currentInstalledToolGrant(actionHost, t.pack, t.name!, toolGrant, subjectOf(t))) continue;
    // task.get is the only grantable host action so far; the descriptor contract refuses any other.
    let projects: string[] = [];
    if (t.descriptor!.grants.includes("task.get")) {
      const taskGrant = () => stored.grants.find((g) => g.packId === t.pack) ?? null;
      if (!taskGrants.has(t.pack)) taskGrants.set(t.pack, currentInstalledTaskGrant(actionHost, t.pack, taskGrant, subjectOf(t)));
      const grant = taskGrants.get(t.pack);
      if (!grant) continue;
      projects = grant.projects;
    }
    out.set(t.name!, { tool: t as Exposed["tool"], projects });
  }
  return out;
}

function definition({ tool }: Exposed): Tool {
  const d = tool.descriptor;
  return {
    name: d.name,
    ...(d.title ? { title: d.title } : {}),
    description: d.description,
    inputSchema: d.inputSchema as unknown as Tool["inputSchema"],
    ...(d.annotations ? { annotations: d.annotations } : {}),
  };
}

const failure = (message: string, details: Record<string, unknown> = {}): CallToolResult =>
  ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: message, ...details }) }] });

function reply(stdout: Buffer): CallToolResult {
  let value: unknown;
  try {
    value = JSON.parse(stdout.toString("utf8"));
  } catch {
    return failure("the tool returned no JSON reply");
  }
  const v = value as { content?: unknown; isError?: unknown };
  if (v && typeof v === "object" && Array.isArray(v.content) &&
      v.content.every((c) => c && typeof c === "object" && c.type === "text" && typeof c.text === "string")) {
    return { content: v.content.map((c: { text: string }) => ({ type: "text" as const, text: c.text })), ...(v.isError === true ? { isError: true } : {}) };
  }
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/** Core's own credential and control names: never passed to a handler, even if a pack declares them. */
const RESERVED_ENV_PREFIXES = ["DODD_MCP_", "DODD_SERVICE_", "DODD_SUPERVISOR_", "DODD_PACK_SERVICE"];

/** Environment names every handler gets (compared upper-case), besides LC_* and the DODD_* it is given. */
const PASSED_ENV = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR",
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG", "LANGUAGE", "TZ"]);

/**
 * Stop a handler and what it started: taskkill /T /F on Windows (descendants by parent, detached ones
 * included, while the handler lives); on POSIX SIGTERM to its process group, then SIGKILL after a grace.
 * A POSIX descendant that starts its own session leaves the group and is out of reach.
 */
function stopTree(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
    return;
  }
  const signal = (s: NodeJS.Signals) => { try { process.kill(-pid, s); } catch { /* gone */ } };
  signal("SIGTERM");
  setTimeout(() => signal("SIGKILL"), 1000).unref();
}

/** Run one call of a handler: its own process, a minimal environment, bounded output, stopped with its tree at the timeout. */
export function runPackTool(host: PackToolHost, { tool, projects }: Exposed, args: Record<string, unknown>): Promise<CallToolResult> {
  if (!isFileInside(tool.handlerFile, tool.packDir)) return Promise.resolve(failure("the tool's handler is missing"));
  // Only what a process needs to run, plus the names the pack declares in requires.secrets: never
  // the MCP server's own credentials.
  const folder = classifyPackFolder(tool.packDir);
  const declared = new Set<string>(folder.kind === "contract" ? folder.manifest?.requires.secrets ?? [] : []);
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    const key = k.toUpperCase();
    // Core's own credentials stay out even when a pack declares them.
    const reserved = RESERVED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
    if (PASSED_ENV.has(key) || key.startsWith("LC_") || (declared.has(k) && !reserved)) env[k] = v;
  }
  Object.assign(env, {
    DODD_CORE_ROOT: host.coreRoot, DODD_WORKSPACE_ROOT: host.workspaceRoot, DODD_HOME: host.workspaceRoot,
    DODD_PACK_ROOT: tool.packDir, DODD_TOOL_NAME: tool.name,
  });
  const request = JSON.stringify({ protocol: TOOL_CALL_PROTOCOL, tool: tool.name, arguments: args, grant: { actions: tool.descriptor.grants, projects } });
  return new Promise((resolveCall) => {
    // POSIX: its own process group, so a stop reaches the processes it started.
    const child = spawn(process.execPath, [tool.handlerFile], { cwd: tool.packDir, env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true, detached: process.platform !== "win32" });
    const chunks: Buffer[] = [];
    let size = 0;
    let outcome: CallToolResult | null = null;
    const finish = (result: CallToolResult) => {
      if (outcome) return;
      outcome = result;
      clearTimeout(timer);
      // POSIX: always clear the process group (what the handler left running); Windows: while it runs.
      if (process.platform !== "win32" || (child.exitCode === null && child.signalCode === null)) stopTree(child);
      resolveCall(result);
    };
    const timer = setTimeout(() => finish(failure("the tool timed out", { timeoutMs: tool.descriptor.timeoutMs })), tool.descriptor.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_TOOL_OUTPUT_BYTES) finish(failure("the tool's reply is too large"));
      else chunks.push(chunk);
    });
    child.on("error", () => finish(failure("the tool could not start")));
    const done = (code: number | null) => finish(code === 0 ? reply(Buffer.concat(chunks)) : failure("the tool failed", { exitCode: code }));
    child.on("close", done);
    // A process the handler left behind can hold stdout open; after the handler exits, give its
    // output a moment to drain, then answer without waiting for that pipe to close.
    child.on("exit", (code) => setTimeout(() => done(code), EXIT_GRACE_MS).unref());
    child.stdin.on("error", () => {});
    child.stdin.end(request);
  });
}

/**
 * Compose pack tools into a server's tools/list and tools/call. Call it right after constructing the
 * McpServer, before any core tool is registered: it intercepts the SDK's own handlers when they are
 * installed. Core tools always win and keep their handlers. A name that is not a core tool and not
 * currently exposed falls through to the SDK's own unknown-tool answer, so a refused pack tool cannot
 * be told apart from a missing one.
 */
export function attachPackTools(server: McpServer, host: PackToolHost): void {
  const low = server.server;
  const set = low.setRequestHandler.bind(low) as (schema: unknown, handler: Handler) => void;
  let coreList: Handler | null = null;
  let coreCall: Handler | null = null;
  let coreNames: Set<string> | null = null;
  const namesOfCore = async (request: unknown, extra: unknown) =>
    coreNames ??= new Set(((await coreList!(request, extra)) as { tools: Tool[] }).tools.map((t) => t.name));

  (low as unknown as { setRequestHandler: (schema: unknown, handler: Handler) => void }).setRequestHandler = (schema, handler) => {
    if (schema === ListToolsRequestSchema) {
      coreList = handler;
      return set(schema, async (request, extra) => {
        const core = (await handler(request, extra)) as { tools: Tool[] };
        coreNames = new Set(core.tools.map((t) => t.name));
        return { ...core, tools: [...core.tools, ...[...exposed(host, coreNames).values()].map(definition)] };
      });
    }
    if (schema === CallToolRequestSchema) {
      coreCall = handler;
      return set(schema, async (request, extra) => {
        const name: string = request?.params?.name;
        if (coreList && !(await namesOfCore({ method: "tools/list", params: {} }, extra)).has(name)) {
          const tool = exposed(host, coreNames!, name).get(name);
          if (tool) {
            const args = request.params.arguments ?? {};
            if (Buffer.byteLength(JSON.stringify(args)) > MAX_ARGUMENT_BYTES) return failure("the arguments are too large");
            const check = validateToolArguments(tool.tool.descriptor.inputSchema, args);
            if (!check.ok) return failure("invalid arguments", { issues: check.errors });
            return runPackTool(host, tool, args);
          }
        }
        return coreCall!(request, extra);
      });
    }
    return set(schema, handler);
  };
}
