// Shared Stateless Streamable HTTP transport for the Dodd MCP server.
//
// Runs once per workstation (default 127.0.0.1:38474/mcp, managed by the prod
// dashboard) so Claude Code, Codex, and Antigravity sessions share one server
// process and survive dashboard/core restarts seamlessly without losing tools.
//
// Security:
//  - Binds loopback only (127.0.0.1 / localhost / ::1).
//  - Rejects any non-loopback Host header (DNS rebinding protection).
//  - Rejects any request carrying an Origin header and all OPTIONS preflights
//    (cross-origin browser POST protection; local MCP clients never send Origin).

import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { DEFAULT_MCP_PORT } from "@dodd/core-lib/mcp-ports";
import { withActivityActor } from "@dodd/tasks";
import { defaultScan } from "./leak-scan.ts";
import { createDoddServer, type ServerOptions, type Workspace } from "./server.ts";

export const DEFAULT_MCP_HOST = "127.0.0.1";
export { DEFAULT_MCP_PORT };

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const VALID_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;

export interface HttpMcpOptions extends ServerOptions {
  host?: string;
  port?: number;
  version?: string;
}

export interface HttpMcpHandle {
  server: http.Server;
  host: string;
  port: number;
  url: string;
  healthUrl: string;
  close: () => Promise<void>;
}

function hostnameOf(hostHeader: string | undefined): string {
  if (!hostHeader) return "";
  if (hostHeader.startsWith("[")) {
    const end = hostHeader.indexOf("]");
    return end >= 0 ? hostHeader.slice(0, end + 1).toLowerCase() : "";
  }
  return hostHeader.split(":")[0].toLowerCase();
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "private, no-store",
    Connection: "close",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function readCoreVersion(codeRoot: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(codeRoot, "package.json"), "utf8")) as { version?: unknown };
    if (typeof pkg.version === "string" && pkg.version) return pkg.version;
  } catch {
    /* fallback below */
  }
  return "0.1.0";
}

/**
 * Determine caller harness and activity actor from path (`/mcp/<harness>`),
 * query (`?harness=...&actor=...`), or headers (`x-dodd-harness`, `x-dodd-actor`).
 * Returns null if the URL path is not `/mcp` or `/mcp/<valid-harness>`.
 */
export function parseMcpRoute(reqUrl: string | undefined, headers: IncomingMessage["headers"] = {}): { harness: string; actor: string } | null {
  let url: URL;
  try {
    url = new URL(reqUrl ?? "/", "http://127.0.0.1");
  } catch {
    return null;
  }
  const pathMatch = /^\/mcp(?:\/([^/]+))?\/?$/.exec(url.pathname);
  if (!pathMatch) return null;

  const pathSeg = pathMatch[1];
  if (pathSeg !== undefined && !VALID_NAME_RE.test(pathSeg)) return null;

  const rawHarness =
    pathSeg ??
    url.searchParams.get("harness")?.trim() ??
    (typeof headers["x-dodd-harness"] === "string" ? headers["x-dodd-harness"].trim() : undefined);
  const harness = rawHarness && VALID_NAME_RE.test(rawHarness) ? rawHarness : "claude-code";

  const rawActor =
    url.searchParams.get("actor")?.trim() ??
    (typeof headers["x-dodd-actor"] === "string" ? headers["x-dodd-actor"].trim() : undefined);
  const actor = rawActor && VALID_NAME_RE.test(rawActor) ? rawActor : harness === "claude-code" ? "claude" : harness;

  return { harness, actor };
}

export async function startHttpMcpServer(ws: Workspace, opts: HttpMcpOptions = {}): Promise<HttpMcpHandle> {
  const host = (opts.host ?? DEFAULT_MCP_HOST).trim() || DEFAULT_MCP_HOST;
  if (!LOOPBACK_HOSTS.has(host.toLowerCase())) {
    throw new Error(`Refusing to bind Dodd MCP HTTP server to non-loopback host "${host}".`);
  }
  const requestedPort = opts.port ?? DEFAULT_MCP_PORT;
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error(`Invalid Dodd MCP HTTP port: ${requestedPort}`);
  }

  const workspaceRoot = dirname(ws.contentDir);
  const codeRoot = opts.codeRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const version = opts.version ?? (existsSync(join(codeRoot, "package.json")) ? readCoreVersion(codeRoot) : "0.1.0");
  const startedAt = new Date().toISOString();
  const sharedScan = opts.scan ?? defaultScan(codeRoot);

  const server = http.createServer(async (req, res) => {
    req.on("error", () => {});
    // Loopback stateless daemon: close each HTTP/1.1 connection after responding
    // so clients never pool idle keep-alive sockets that ECONNRESET on the first
    // POST after a dashboard/MCP restart or upgrade.
    res.shouldKeepAlive = false;
    res.setHeader("Connection", "close");

    if (!LOOPBACK_HOSTS.has(hostnameOf(req.headers.host))) {
      return sendJson(res, 403, { error: "The Dodd MCP server only answers on localhost." });
    }
    if ((typeof req.headers.origin === "string" && req.headers.origin.trim() !== "") || req.method === "OPTIONS") {
      return sendJson(res, 403, { error: "Cross-origin requests are refused by the local Dodd MCP server." });
    }

    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      return sendJson(res, 400, { error: "Invalid request URL." });
    }

    if (pathname === "/health" || pathname === "/health/") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "GET, HEAD" });
      }
      if (req.method === "HEAD") {
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "private, no-store", Connection: "close" });
        res.end();
        return;
      }
      return sendJson(res, 200, {
        ok: true,
        service: "dodd-mcp",
        version,
        workspace: workspaceRoot,
        codeRoot,
        pid: process.pid,
        startedAt,
        transport: "streamable-http",
        stateless: true,
      });
    }

    const route = parseMcpRoute(req.url, req.headers);
    if (!route) {
      return sendJson(res, 404, { error: "Not found. Use /mcp or /health." });
    }

    if (req.method !== "POST") {
      return sendJson(
        res,
        405,
        {
          jsonrpc: "2.0",
          error: { code: -32000, message: "Method not allowed: stateless Streamable HTTP accepts POST only." },
          id: null,
        },
        { Allow: "POST" },
      );
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const mcpServer = createDoddServer(ws, {
      ...opts,
      codeRoot,
      scan: sharedScan,
      harness: route.harness,
      actor: route.actor,
      allowEnvSessionId: false,
    });

    try {
      await mcpServer.connect(transport);
      await withActivityActor(route.actor, () => transport.handleRequest(req, res), "mcp");
    } catch (err) {
      console.error("[dodd-mcp] HTTP request error:", err);
      sendJson(res, 500, {
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal error handling MCP request." },
        id: null,
      });
    } finally {
      await transport.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (err: Error) => {
      server.removeListener("listening", onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolveListen();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(requestedPort, host);
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : requestedPort;
  const hostForUrl = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  let closed = false;

  return {
    server,
    host,
    port,
    url: `http://${hostForUrl}:${port}/mcp`,
    healthUrl: `http://${hostForUrl}:${port}/health`,
    close: () => {
      if (closed) return Promise.resolve();
      closed = true;
      return new Promise<void>((resolveClose) => {
        const forceTimer = setTimeout(() => {
          server.closeAllConnections?.();
        }, 250);
        forceTimer.unref();
        server.close(() => {
          clearTimeout(forceTimer);
          resolveClose();
        });
        server.closeIdleConnections?.();
      });
    },
  };
}
