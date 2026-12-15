import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type LoopbackOptions = {
  port: number;
  upstreamUrl: string;
  localToken: string;
  upstreamHeaders: Record<string, string>;
  parentPid?: number;
  // Tests exercise the HTTP boundary without disabling production TLS verification.
  fetchUpstream?: typeof fetch;
};

const HOP_HEADERS = new Set(["host", "connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "content-length", "proxy-authorization", "proxy-authenticate"]);
const REQUEST_HEADERS = ["accept", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id"];
const RESPONSE_HEADERS = ["content-type", "mcp-session-id", "mcp-protocol-version", "retry-after"];

export function validateBridgeConfig(options: Pick<LoopbackOptions, "upstreamUrl" | "localToken" | "upstreamHeaders">): void {
  if (!options.localToken.trim() || /[\r\n]/.test(options.localToken)) throw new Error("local bearer token is required");
  const url = new URL(options.upstreamUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error("upstream must be an HTTPS URL without credentials or fragment");
  if (!options.upstreamHeaders || Array.isArray(options.upstreamHeaders) || typeof options.upstreamHeaders !== "object") throw new Error("upstream headers must be an object");
  for (const [key, value] of Object.entries(options.upstreamHeaders)) {
    if (HOP_HEADERS.has(key.toLowerCase()) || REQUEST_HEADERS.includes(key.toLowerCase()) || typeof value !== "string" || !value.trim() || /[\r\n]/.test(value)) throw new Error("invalid upstream authentication headers");
    new Headers({ [key]: value });
  }
  if (!Object.keys(options.upstreamHeaders).length) throw new Error("upstream authentication headers are required");
}

function json(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify({ ok: false, error }));
}

async function requestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024 * 1024) throw new Error("body-too-large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function startLoopbackProxy(options: LoopbackOptions): Promise<{ url: string; close: () => Promise<void> }> {
  validateBridgeConfig(options);
  const token = Buffer.from(`Bearer ${options.localToken}`);
  const controllers = new Set<AbortController>();
  let stopping = false;
  const server = createServer(async (req, res) => {
    const port = (server.address() as { port: number }).port;
    // Native clients only: reject browser origins and DNS rebinding.
    if (stopping || req.socket.remoteAddress !== "127.0.0.1" || ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host ?? "") || req.headers.origin !== undefined) {
      json(res, 403, "Loopback native clients only.");
      return;
    }
    const supplied = Buffer.from(req.headers.authorization ?? "");
    if (supplied.length !== token.length || !timingSafeEqual(supplied, token)) {
      json(res, 401, "Invalid loopback MCP token.");
      return;
    }
    if (req.url === "/health" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ ok: true, service: "dodd-mcp-bridge", pid: process.pid, parentPid: options.parentPid ?? null }));
      return;
    }
    if (req.url !== "/mcp" && req.url !== "/mcp/") { json(res, 404, "Not found."); return; }
    if (!["GET", "POST", "DELETE"].includes(req.method ?? "")) {
      res.setHeader("allow", "GET, POST, DELETE");
      json(res, 405, "Method not allowed.");
      return;
    }
    if (Number(req.headers["content-length"] ?? 0) > 1024 * 1024) {
      json(res, 413, "MCP request exceeds 1 MiB."); req.resume(); return;
    }
    const controller = new AbortController();
    controllers.add(controller);
    const abort = () => controller.abort();
    res.once("close", abort);
    // Bound stalled upstreams and SSE streams; clients reconnect using Last-Event-ID.
    const timeout = setTimeout(abort, 300_000);
    timeout.unref();
    try {
      const body = req.method === "POST" ? await requestBody(req) : undefined;
      const headers = new Headers(options.upstreamHeaders);
      for (const key of REQUEST_HEADERS) {
        const value = req.headers[key];
        if (typeof value === "string") headers.set(key, value);
      }
      headers.set("accept-encoding", "identity");
      const upstream = await (options.fetchUpstream ?? fetch)(options.upstreamUrl, {
        method: req.method, headers, body, redirect: "manual", signal: controller.signal,
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel();
        json(res, 502, "MCP upstream redirected; check its URL and authentication."); return;
      }
      res.statusCode = upstream.status;
      res.setHeader("cache-control", "no-store");
      for (const key of RESPONSE_HEADERS) {
        const value = upstream.headers.get(key);
        if (value !== null) res.setHeader(key, value);
      }
      // A quiet SSE subscription must establish before its first event arrives.
      if (upstream.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream")) res.flushHeaders();
      if (upstream.body) await pipeline(Readable.fromWeb(upstream.body as never), res);
      else res.end();
    } catch (err) {
      if (!res.destroyed && !res.headersSent) json(res, err instanceof Error && err.message === "body-too-large" ? 413 : 502, "MCP request failed.");
      else res.destroy();
    } finally {
      clearTimeout(timeout);
      res.removeListener("close", abort);
      controllers.delete(controller);
    }
  });
  server.requestTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
  });
  let closing: Promise<void> | undefined;
  let parentTimer: NodeJS.Timeout | undefined;
  const close = () => closing ??= (async () => {
    stopping = true;
    if (parentTimer) clearInterval(parentTimer);
    for (const controller of controllers) controller.abort();
    const closed = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await closed;
  })();
  if (options.parentPid && options.parentPid > 0) {
    parentTimer = setInterval(() => {
      try { process.kill(options.parentPid!, 0); } catch { void close(); }
    }, 2000);
    parentTimer.unref();
  }
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/mcp`, close };
}
