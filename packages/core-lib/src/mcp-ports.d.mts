export const DEFAULT_MCP_PORT: number;
export function parseMcpPort(raw: string | undefined): number;
export function isManagedMcpPort(port: number): boolean;
export function resolveMcpBridgePort(env: NodeJS.ProcessEnv): number | undefined;
