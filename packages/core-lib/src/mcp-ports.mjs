export const DEFAULT_MCP_PORT = 38474;
const DEFAULT_BRIDGE_PORT = 38475;

export function parseMcpPort(raw) {
  return Number(raw?.trim() || DEFAULT_MCP_PORT);
}

export function isManagedMcpPort(port) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function resolveMcpBridgePort(env) {
  const port = Number(env.DODD_MCP_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT);
  const builtin = parseMcpPort(env.DODD_MCP_PORT);
  if (!isManagedMcpPort(port) || [38472, 38473, builtin].includes(port)) return undefined;
  return port;
}
