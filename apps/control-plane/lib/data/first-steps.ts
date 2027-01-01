import "server-only";

// The three first steps on Overview: connect an agent, add a project, let the agent make a task. Nothing is kept about them: each state is
// read from what is there, and with the first content of a workspace there are no steps any more.
// Pinned by scripts/first-steps.selftest.ts.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OFF_FOR_WEB } from "@dodd/core-lib/child-process";
import { quoteCommandArg } from "@dodd/core-lib/command-quote";
import { DEFAULT_MCP_PORT, mcpPortFor, mcpPortProblem } from "@dodd/core-lib/mcp-ports";
import { CONTENT_ROOT, PORT, ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { taskStore } from "@/lib/data/tasks";
import { readTable } from "../../../../ops/scripts/lib/codex-toml.mjs";
import { isLocalDoddMcpUrl } from "../../../../ops/scripts/lib/mcp-config.mjs";
import { sameDir } from "./session-homes";

export interface FirstSteps {
  /**
   * `connected` is null when it can't be read. `command` connects the agent that was found on this computer, else Claude Code;
   * null: the shared MCP server is switched off, so there is no command for it, and only a stdio entry, which starts its own, counts.
   */
  agent: { connected: boolean | null; command: string | null };
  /** The name of the one project there is. */
  project: string | null;
  workspace: string;
}

/** Null: the workspace is in use, it can't be read whether it is, or no agent can reach this dashboard (no MCP port). */
export function readFirstSteps(): FirstSteps | null {
  try {
    if (mcpPortFor(process.env, PORT) === null || mcpPortProblem(process.env, PORT) || hasContent()) return null;
    const { projects, error, identityError } = taskStore().settings();
    if (error || identityError || projects.length > 1) return null;
    return { agent: readAgents(), project: projects[0]?.name ?? null, workspace: WORKSPACE_ROOT };
  } catch {
    return null;
  }
}

/** What setup, "Add project" and the jobs write is no content yet. Anything else is; the first file ends the search. */
const NOT_YET = [/^missions\/general\/README\.md$/, /^tasks\/settings\.yaml$/, /^projects\/[^/]+\/(?:project\.yaml|README\.md)$/];
function hasContent(folder = ""): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(CONTENT_ROOT, folder), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  return entries.some((entry) => {
    const rel = folder ? `${folder}/${entry.name}` : entry.name;
    // A deleted task or note is there, too: somebody has worked here.
    if (rel === "ops-runs" || (entry.name.startsWith(".") && rel !== ".trash")) return false;
    return entry.isDirectory() ? hasContent(rel) : !NOT_YET.some((known) => known.test(rel));
  });
}

type Entry = { url?: unknown; enabled?: unknown; env?: { DODD_HOME?: unknown } } | undefined;
/** An agent's entry for Dodd leads to this workspace: by the port of its server, or in the older form by the folder. */
function leadsHere(entry: Entry, off: boolean): boolean {
  if (entry?.enabled === false) return false;
  if (typeof entry?.url === "string" && isLocalDoddMcpUrl(entry.url)) return !off && Number(new URL(entry.url).port) === (mcpPortFor(process.env, PORT) ?? DEFAULT_MCP_PORT);
  return typeof entry?.env?.DODD_HOME === "string" && sameDir(entry.env.DODD_HOME, WORKSPACE_ROOT);
}

/** The entry is where `dodd sync <agent>` writes it (ops/scripts/claude-sync.mjs, codex-sync.mjs, agy-sync.mjs). */
function readAgents(): FirstSteps["agent"] {
  const { env } = process, home = os.homedir();
  // The supervisor also sets DODD_MCP_HTTP=0 here while it runs the server itself, and then names it in this list.
  const off = env.DODD_MCP_HTTP === "0" && !env[OFF_FOR_WEB]?.split(",").includes("DODD_MCP_HTTP");
  const claude = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), codex = env.CODEX_HOME || path.join(home, ".codex");
  const antigravity = env.AGY_HOME || env.ANTIGRAVITY_HOME || env.GEMINI_HOME || path.join(home, ".gemini");
  type Json = { mcpServers?: { dodd?: Entry }; projects?: Record<string, { mcpServers?: { dodd?: Entry }; disabledMcpServers?: string[] }> };
  const agents = [
    {
      name: "claude-code", homes: [claude], file: env.CLAUDE_CONFIG_DIR ? path.join(claude, ".claude.json") : path.join(home, ".claude.json"),
      here: (text: string) => {
        const all = JSON.parse(text) as Json;
        // In the workspace's folder, where the card says to open the agent: its own entry wins, and Dodd can be switched off there.
        const own = Object.entries(all.projects ?? {}).filter(([dir]) => sameDir(dir, WORKSPACE_ROOT)).map(([, settings]) => settings);
        if (own.some((settings) => settings?.disabledMcpServers?.includes("dodd"))) return false;
        return leadsHere(own.find((settings) => settings?.mcpServers?.dodd)?.mcpServers?.dodd ?? all.mcpServers?.dodd, off);
      },
    },
    { name: "codex", homes: [codex], file: path.join(codex, "config.toml"), here: (text: string) => leadsHere(readTable(text, ["mcp_servers", "dodd"]).values as Entry, off) },
    {
      name: "antigravity", homes: ["antigravity", "config"].map((dir) => path.join(antigravity, dir)), file: path.join(antigravity, "config", "plugins", "dodd", "mcp_config.json"),
      here: (text: string) => leadsHere((JSON.parse(text) as Json).mcpServers?.dodd, off),
    },
  ];
  const states = agents.map(({ file, here }) => {
    try {
      return here(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? false : null;
    }
  });
  const found = agents.find(({ homes }) => homes.some((dir) => fs.existsSync(dir)))?.name ?? "claude-code";
  // As packages/core-lib/src/core-dist.mjs decides it: a release, and no clone.
  const installed = fs.existsSync(path.join(ROOT, "dodd-release.json")) && !fs.existsSync(path.join(ROOT, ".git"));
  const quoted = (value: string) => quoteCommandArg(value, { quotes: "double" });
  // Without it, `dodd sync` writes the default port: on a moved dashboard that would connect the agent to another install.
  const port = mcpPortFor(process.env, PORT);
  const moved = Number.isInteger(port) && port !== DEFAULT_MCP_PORT ? ` --mcp-port ${port}` : "";
  return {
    connected: states.includes(true) || (states.includes(null) ? null : false),
    command: off ? null : (installed ? `npx @dodd-zone/dodd@latest sync ${found}` : `node ${quoted(path.join(ROOT, "ops", "scripts", "dodd.mjs"))} sync ${found} --ws ${quoted(WORKSPACE_ROOT)}`) + moved,
  };
}
