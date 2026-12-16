export const DEFAULT_MCP_PORT = 38474;
const DEFAULT_BRIDGE_PORT = 38475;
const PROD_DASHBOARD_PORT = 38472;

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

/**
 * The MCP port of an install whose dashboard runs on `dashboardPort`: the dashboard port
 * plus 2, the default pair's offset (38472 -> 38474). Null when that would leave the managed
 * range or land on one of the default install's ports (38472-38475).
 */
export function derivedMcpPort(dashboardPort) {
  if (dashboardPort === PROD_DASHBOARD_PORT) return DEFAULT_MCP_PORT;
  const port = dashboardPort + 2;
  return isManagedMcpPort(port) && (port < 38472 || port > 38475) ? port : null;
}

/**
 * Whether a dashboard on `dashboardPort` runs the shared MCP server: the default install
 * (38472), or an install moved with `dodd start --port <n>`, which sets DODD_MCP_PORT to the
 * port derived from <n>. A staging copy or a test dashboard on another port does not.
 */
export function runsMcpServer(dashboardPort, env) {
  if (dashboardPort === PROD_DASHBOARD_PORT) return true;
  const derived = derivedMcpPort(dashboardPort);
  return derived !== null && env.DODD_MCP_PORT?.trim() === String(derived);
}

/** The MCP port that belongs with a dashboard port: DODD_MCP_PORT when set, else the derived port, else the default. */
export function mcpPortFor(env, dashboardPort) {
  const raw = env.DODD_MCP_PORT?.trim();
  if (raw) return parseMcpPort(raw);
  return (dashboardPort === undefined ? null : derivedMcpPort(dashboardPort)) ?? DEFAULT_MCP_PORT;
}
