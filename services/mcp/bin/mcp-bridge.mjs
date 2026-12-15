#!/usr/bin/env node
import { register } from "tsx/esm/api";
import { resolveMcpBridgePort } from "@dodd/core-lib/mcp-ports";

register();
const { aliasLegacyEnv } = await import("@dodd/core-lib/legacy-names");
const { startLoopbackProxy, validateBridgeConfig } = await import("../src/loopback.ts");
const env = process.env;
aliasLegacyEnv(env);
try {
  const port = resolveMcpBridgePort(env);
  if (port === undefined) throw new Error("invalid port");
  const options = {
    port,
    upstreamUrl: env.DODD_MCP_BRIDGE_URL?.trim() ?? "",
    localToken: env.DODD_MCP_BRIDGE_TOKEN?.trim() ?? "",
    upstreamHeaders: JSON.parse(env.DODD_MCP_BRIDGE_HEADERS ?? "{}"),
    parentPid: Number(env.DODD_MCP_BRIDGE_PARENT_PID ?? "0") || undefined,
  };
  validateBridgeConfig(options);
  const server = await startLoopbackProxy(options);
  console.error(`[dodd-mcp-bridge] serving ${server.url}`);
  const stop = () => void server.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
} catch {
  // Never print configuration, parse errors or fetch errors: they may contain credentials.
  console.error("[dodd-mcp-bridge] startup failed; check bridge configuration and port availability");
  process.exitCode = 2;
}
