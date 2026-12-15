import { resolveMcpBridgePort } from '../../../packages/core-lib/src/mcp-ports.mjs';
import { aliasLegacyEnv } from './legacy-names.mjs';

/** Read-only probe. Never include environment values or exception messages in diagnostics. */
export async function checkMcpBridge({ env = process.env, fetch: fetcher = globalThis.fetch } = {}) {
  env = { ...env };
  aliasLegacyEnv(env);
  if (env.DODD_MCP_BRIDGE !== '1') return { result: 'skip', detail: 'optional bridge is disabled in this environment' };
  const port = resolveMcpBridgePort(env);
  if (port === undefined) return { result: 'fail', detail: 'invalid or reserved bridge port' };
  if (!env.DODD_MCP_BRIDGE_TOKEN?.trim() || !env.DODD_MCP_BRIDGE_URL?.trim() || !env.DODD_MCP_BRIDGE_HEADERS?.trim()) return { result: 'fail', detail: 'bridge URL, token or authentication headers are missing' };
  try {
    const res = await fetcher(`http://127.0.0.1:${port}/health`, {
      headers: { Authorization: `Bearer ${env.DODD_MCP_BRIDGE_TOKEN.trim()}` }, signal: AbortSignal.timeout(1000), redirect: 'error',
    });
    const body = await res.json();
    if (res.ok && body?.ok === true && body?.service === 'dodd-mcp-bridge') return { result: 'ok', detail: 'authenticated bridge listener responds; upstream access is not checked' };
    return { result: 'fail', detail: 'bridge health or local authentication failed' };
  } catch { return { result: 'fail', detail: 'bridge listener unavailable; check the dashboard environment and startup log' }; }
}
