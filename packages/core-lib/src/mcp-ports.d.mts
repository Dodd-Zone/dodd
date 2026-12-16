export const DEFAULT_MCP_PORT: number;
export function parseMcpPort(raw: string | undefined): number;
export function isManagedMcpPort(port: number): boolean;
export function resolveMcpBridgePort(env: NodeJS.ProcessEnv): number | undefined;
export function derivedMcpPort(dashboardPort: number): number | null;
export function runsMcpServer(dashboardPort: number, env: NodeJS.ProcessEnv): boolean;
export function mcpPortFor(env: NodeJS.ProcessEnv, dashboardPort?: number): number | null;
export function mcpEnvironmentFor(env: NodeJS.ProcessEnv, dashboardPort: number): NodeJS.ProcessEnv;
export function plannedMcpPort(env: NodeJS.ProcessEnv, dashboardPort: number): number | null;
