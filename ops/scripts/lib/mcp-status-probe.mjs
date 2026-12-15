import { resolveMcpBridgePort } from '../../../packages/core-lib/src/mcp-ports.mjs';

// A bounded, status-only probe. Response bodies, exception text and headers must
// never be returned to callers or printed: they may contain upstream secrets.
async function responseJson(response) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = []; let size = 0;
  const sse = (response.headers.get('content-type') ?? '').includes('text/event-stream');
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) { await reader.cancel(); return null; }
      chunks.push(value);
      if (sse) {
        const current = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
        const events = current.split(/\r?\n\r?\n/);
        for (const event of events.slice(0, -1)) {
          const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
          if (!data) continue;
          try { const parsed = JSON.parse(data); if (parsed.id != null) { await reader.cancel(); return parsed; } } catch { return null; }
        }
      }
    }
  } finally { reader.releaseLock(); }
  const text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
  try {
    if (sse) {
      const data = text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim());
      for (const line of data) { const value = JSON.parse(line); if (value.id != null) return value; }
      return null;
    }
    return JSON.parse(text);
  } catch { return null; }
}

export async function probeMcpBridge({ env = process.env, fetch: fetcher = globalThis.fetch, tool, args = {}, timeoutMs = 5000 } = {}) {
  const port = resolveMcpBridgePort(env);
  if (port === undefined || !env.DODD_MCP_BRIDGE_TOKEN?.trim()) return { status: 'configuration-error' };
  if (tool !== undefined && (typeof tool !== 'string' || !tool.trim() || !args || typeof args !== 'object' || Array.isArray(args))) return { status: 'configuration-error' };
  const signal = AbortSignal.timeout(timeoutMs);
  const headers = { Authorization: `Bearer ${env.DODD_MCP_BRIDGE_TOKEN.trim()}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  const url = `http://127.0.0.1:${port}/mcp`;
  let session;
  async function post(payload, expectReply = true) {
    const res = await fetcher(url, { method: 'POST', headers: { ...headers, ...(session ? { 'Mcp-Session-Id': session } : {}), ...(payload.method !== 'initialize' ? { 'Mcp-Protocol-Version': '2025-03-26' } : {}) }, body: JSON.stringify(payload), redirect: 'error', signal });
    if (res.status === 401 || res.status === 403) return { status: 'authentication-failed' };
    if (!res.ok) return { status: 'request-failed' };
    if (!session) session = res.headers.get('mcp-session-id') || undefined;
    if (!expectReply) { await res.body?.cancel(); return { status: 'ok' }; }
    const value = await responseJson(res);
    if (!value || value.jsonrpc !== '2.0' || value.error || !value.result || value.id !== payload.id) return { status: 'protocol-error' };
    if (payload.method === 'initialize' && value.result.protocolVersion !== '2025-03-26') return { status: 'protocol-error' };
    return { status: value.result.isError === true ? 'tool-failed' : 'ok' };
  }
  try {
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dodd-status-probe', version: '1.0.0' } } });
    if (init.status !== 'ok') return { phase: 'initialize', status: init.status };
    const ready = await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, false);
    if (ready.status !== 'ok') return { phase: 'initialize', status: ready.status };
    if (!tool) return { phase: 'initialize', status: 'ok' };
    const called = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } });
    return { phase: 'tool', status: called.status };
  } catch (error) {
    return { status: signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'timeout' : 'connection-failed' };
  } finally {
    if (session && !signal.aborted) {
      try {
        const res = await fetcher(url, { method: 'DELETE', headers: { ...headers, 'Mcp-Session-Id': session, 'Mcp-Protocol-Version': '2025-03-26' }, redirect: 'error', signal });
        await res.body?.cancel();
      } catch { /* A failed close never reveals data or replaces the probe result. */ }
    }
  }
}
