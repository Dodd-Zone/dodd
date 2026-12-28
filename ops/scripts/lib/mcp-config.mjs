// Shared constants and helpers for Dodd's local Streamable HTTP MCP endpoint.
import path from "node:path";
import { trimTrailingSlashes } from "../../../packages/core-lib/src/trim-text.mjs";
import { DEFAULT_MCP_PORT } from '../../../packages/core-lib/src/mcp-ports.mjs';

export const DEFAULT_MCP_HOST = "127.0.0.1";
export { DEFAULT_MCP_PORT };

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const VALID_HARNESS = /^[a-z][a-z0-9-]{0,39}$/;

function sameDir(a, b) {
  return !!a && !!b && path.resolve(a).replace(/[\\/]+$/, "").toLowerCase() === path.resolve(b).replace(/[\\/]+$/, "").toLowerCase();
}

/** Build the Streamable HTTP MCP URL for a harness (`claude-code`, `codex`, `antigravity`). */
export function mcpEndpointUrl({ harness, port = DEFAULT_MCP_PORT, host = DEFAULT_MCP_HOST, baseUrl } = {}) {
  const base = trimTrailingSlashes(baseUrl ? String(baseUrl) : `http://${host}:${port}/mcp`);
  return harness ? `${base}/${harness}` : base;
}

/** True when `rawUrl` points to a loopback Dodd Streamable HTTP MCP endpoint (`/mcp` or `/mcp/<harness>`). */
export function isLocalDoddMcpUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:") return false;
    if (!LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) return false;
    const m = /^\/mcp(?:\/([^/]+))?\/?$/.exec(u.pathname);
    if (!m) return false;
    return m[1] === undefined || VALID_HARNESS.test(m[1]);
  } catch {
    return false;
  }
}

/**
 * Probe `http://<host>:<port>/health` for the shared HTTP Dodd MCP server.
 * Returns `{ result: 'ok' | 'fail' | 'skip', detail, body? }`.
 */
export async function checkMcpHealth({
  port = DEFAULT_MCP_PORT,
  host = DEFAULT_MCP_HOST,
  ws,
  fetch: get = globalThis.fetch,
  samePath = sameDir,
  timeoutMs = 1500,
} = {}) {
  try {
    const res = await get(`http://${host}:${port}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { result: "fail", detail: `http ${res.status} from /health` };
    if (!body?.ok || body?.service !== "dodd-mcp") {
      return { result: "fail", detail: `port ${port} answered, not Dodd MCP` };
    }
    if (ws && body.workspace && !samePath(body.workspace, ws)) {
      return { result: "fail", detail: `it serves ${body.workspace}, not this workspace`, foreign: true };
    }
    return {
      result: "ok",
      detail: `http://${host}:${port}/mcp${body.version ? ` (v${body.version})` : ""}`,
      body,
    };
  } catch {
    return { result: "skip", detail: "not running" };
  }
}
