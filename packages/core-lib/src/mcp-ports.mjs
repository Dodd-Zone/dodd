export const DEFAULT_MCP_PORT = 38474;
const DEFAULT_BRIDGE_PORT = 38475;
const PROD_DASHBOARD_PORT = 38472;

/** A decimal port; anything else (0xBB82, 1e4, +80) is NaN, which isManagedMcpPort refuses. */
export function parseMcpPort(raw) {
  const value = raw?.trim();
  if (!value) return DEFAULT_MCP_PORT;
  return /^\d+$/.test(value) ? Number(value) : NaN;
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

/** Why resolveMcpBridgePort gives no port, in a sentence that names the two services that want the same one. It never repeats the value. */
export function mcpBridgePortSentence(env) {
  const port = Number(env.DODD_MCP_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT);
  const why = port === parseMcpPort(env.DODD_MCP_PORT) ? "the MCP bridge and the MCP server (DODD_MCP_PORT) want the same port"
    : port === PROD_DASHBOARD_PORT ? "the MCP bridge and the dashboard want the same port"
    : port === 38473 ? "the MCP bridge and the staging copy want the same port"
    : "DODD_MCP_BRIDGE_PORT is not a port number from 1024 to 65535";
  return `invalid or reserved bridge port: ${why}; set DODD_MCP_BRIDGE_PORT to a free port`;
}

const RESERVED = (port) => port >= 38472 && port <= 38475;

/**
 * The MCP port of an install whose dashboard runs on `dashboardPort`: the dashboard port plus 2, the default
 * pair's offset (38472 -> 38474). Null when that would leave the managed range or land on one of the default
 * install's ports (38472-38475).
 */
export function derivedMcpPort(dashboardPort) {
  if (dashboardPort === PROD_DASHBOARD_PORT) return DEFAULT_MCP_PORT;
  const port = dashboardPort + 2;
  return isManagedMcpPort(port) && !RESERVED(port) ? port : null;
}

/**
 * The MCP port that belongs with a dashboard port, or null when it has none. `dodd start --port <n>` binds
 * DODD_MCP_PORT to its dashboard with DODD_MCP_PORT_FOR=<n>: a value bound to another dashboard port was
 * inherited from another install's environment and is ignored. Otherwise an explicit DODD_MCP_PORT wins; then
 * the default install's 38474, or the port derived from a moved dashboard (null when none can be).
 */
export function mcpPortFor(env, dashboardPort) {
  const raw = env.DODD_MCP_PORT?.trim();
  const bound = env.DODD_MCP_PORT_FOR?.trim();
  const own = String(dashboardPort ?? PROD_DASHBOARD_PORT);
  if (raw && (!bound || bound === own)) return parseMcpPort(raw);
  if (dashboardPort === undefined || dashboardPort === PROD_DASHBOARD_PORT) return DEFAULT_MCP_PORT;
  return derivedMcpPort(dashboardPort);
}

/**
 * Whether a dashboard on `dashboardPort` runs the shared MCP server: the default install (38472), or an
 * install `dodd start --port <n>` moved (DODD_MCP_PORT_FOR=<n>) whose MCP port is a managed port outside
 * 38472-38475. A staging copy or a test dashboard on another port does not.
 */
export function runsMcpServer(dashboardPort, env) {
  if (dashboardPort === PROD_DASHBOARD_PORT) return true;
  if (env.DODD_MCP_PORT_FOR?.trim() !== String(dashboardPort)) return false;
  const port = mcpPortFor(env, dashboardPort);
  return port !== null && isManagedMcpPort(port) && !RESERVED(port) && port !== dashboardPort;
}

/** The MCP port a dashboard on `dashboardPort` runs, as `dodd start` would plan it from `env`, or null for none. */
export function plannedMcpPort(env, dashboardPort) {
  const planned = mcpEnvironmentFor(env, dashboardPort);
  if (!runsMcpServer(dashboardPort, planned)) return null;
  const port = mcpPortFor(planned, dashboardPort);
  return port !== null && isManagedMcpPort(port) && port !== dashboardPort ? port : null;
}

/** Why the DODD_MCP_PORT of a dashboard on `dashboardPort` leaves it without an MCP server, as a fixed code; null when it doesn't. */
export function mcpPortProblem(env, dashboardPort) {
  const raw = env.DODD_MCP_PORT?.trim();
  const bound = env.DODD_MCP_PORT_FOR?.trim();
  if (env.DODD_MCP_HTTP === "0" || !raw || (bound && bound !== String(dashboardPort)) || plannedMcpPort(env, dashboardPort) !== null) return null;
  const port = parseMcpPort(raw);
  if (!isManagedMcpPort(port)) return "invalid-port";
  return port === dashboardPort ? "dashboard-port" : "reserved-port";
}

export const MCP_PORT_PROBLEMS = Object.freeze(["invalid-port", "dashboard-port", "reserved-port"]);

/** What a person reads for such a code, or for a port that is taken ("port-in-use", "other-workspace", "other-dashboard"). It never repeats the value. */
export function mcpPortSentence(code, port = null) {
  const at = port === null ? "its port" : `its port ${port}`;
  const [why, fix] = {
    "invalid-port": ["DODD_MCP_PORT is not a port number from 1024 to 65535", "unset it or give it a free port"],
    "dashboard-port": ["DODD_MCP_PORT is the dashboard's own port", "unset it or give it a free port"],
    "reserved-port": ["DODD_MCP_PORT is one of 38472 to 38475, which are kept for the Dodd on port 38472", "unset it or give it a free port"],
    "port-in-use": [`${at} is used by another program`, "stop that program or set DODD_MCP_PORT to a free port"],
    "other-dashboard": [`${at} serves the Dodd dashboard of another workspace`, "set DODD_MCP_PORT to a free port"],
    "other-workspace": [`${at} serves the MCP server of another workspace`, "set DODD_MCP_PORT to a free port"],
  }[code];
  return `The MCP server does not run, so agents have no Dodd tools: ${why}; ${fix}, then start Dodd again with --restart. A session log can be saved without it: dodd log write --help.`;
}

/**
 * The environment `dodd start|open|update --port <n>` passes on: DODD_MCP_PORT bound to <n> with
 * DODD_MCP_PORT_FOR (derived unless set explicitly; removed when none can be). The default port binds too
 * (DODD_MCP_PORT_FOR=38472), after dropping a value inherited from a moved install, so a shell it starts
 * never passes its explicit port on to another install as that install's own.
 */
export function mcpEnvironmentFor(env, dashboardPort) {
  const next = { ...env };
  const bound = env.DODD_MCP_PORT_FOR?.trim();
  if (dashboardPort === PROD_DASHBOARD_PORT) {
    if (bound && bound !== String(PROD_DASHBOARD_PORT)) delete next.DODD_MCP_PORT;
    next.DODD_MCP_PORT_FOR = String(PROD_DASHBOARD_PORT);
    return next;
  }
  const port = mcpPortFor(env, dashboardPort);
  if (port === null) delete next.DODD_MCP_PORT;
  else next.DODD_MCP_PORT = String(port);
  next.DODD_MCP_PORT_FOR = String(dashboardPort);
  return next;
}
