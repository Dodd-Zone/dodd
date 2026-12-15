import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { probeMcpBridge } from './lib/mcp-status-probe.mjs';

const marker = 'synthetic-private-marker';
const env = { DODD_MCP_BRIDGE_TOKEN: marker, DODD_MCP_BRIDGE_PORT: '38475' };
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'mock-session' } });
const ok = async (_url, request) => {
  const message = JSON.parse(request.body);
  if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
  return json({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', content: [{ text: marker }] } });
};
const good = await probeMcpBridge({ env, fetch: ok, tool: 'example' });
assert.deepEqual(good, { phase: 'tool', status: 'ok' });
const noTool = await probeMcpBridge({ env, fetch: ok });
assert.deepEqual(noTool, { phase: 'initialize', status: 'ok' });
const refused = await probeMcpBridge({ env, fetch: async () => new Response(marker, { status: 401 }) });
assert.deepEqual(refused, { phase: 'initialize', status: 'authentication-failed' });
const bad = await probeMcpBridge({ env, fetch: async () => { throw new Error(marker); } });
assert.deepEqual(bad, { status: 'connection-failed' });
const malformed = await probeMcpBridge({ env, fetch: async () => new Response(marker, { headers: { 'Content-Type': 'application/json' } }) });
assert.deepEqual(malformed, { phase: 'initialize', status: 'protocol-error' });
const oversized = await probeMcpBridge({ env, fetch: async () => new Response(marker.repeat(100000), { headers: { 'Content-Type': 'application/json' } }) });
assert.deepEqual(oversized, { phase: 'initialize', status: 'protocol-error' });
const timeout = await probeMcpBridge({ env, timeoutMs: 5, fetch: async (_url, { signal }) => new Promise((_resolve, reject) => {
  const handle = setTimeout(() => reject(new Error(marker)), 1000);
  signal.addEventListener('abort', () => { clearTimeout(handle); reject(new Error(marker)); });
}) });
assert.deepEqual(timeout, { status: 'timeout' });
const toolError = await probeMcpBridge({ env, tool: 'example', fetch: async (_url, request) => {
  const message = JSON.parse(request.body);
  if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
  return json({ jsonrpc: '2.0', id: message.id, result: message.method === 'tools/call' ? { isError: true, content: [{ text: marker }] } : { protocolVersion: '2025-03-26' } });
} });
assert.deepEqual(toolError, { phase: 'tool', status: 'tool-failed' });
assert.ok(!JSON.stringify([good, noTool, refused, bad, malformed, oversized, timeout, toolError]).includes(marker));
const server = http.createServer((req, res) => {
  assert.equal(req.headers.authorization, `Bearer ${marker}`);
  if (req.method === 'DELETE') { res.writeHead(204); res.end(); return; }
  let body = ''; req.setEncoding('utf8'); req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const message = JSON.parse(body);
    if (message.method === 'notifications/initialized') { res.writeHead(202); res.end(); return; }
    if (message.method !== 'initialize') {
      assert.equal(req.headers['mcp-session-id'], 'fixture-session');
      assert.equal(req.headers['mcp-protocol-version'], '2025-03-26');
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 'fixture-session' });
    res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-03-26', content: [{ text: marker }] } })}\n\n`);
    // Keep the stream open; the client must stop after the matching event.
  });
});
server.listen(0, '127.0.0.1'); await once(server, 'listening');
try {
  const result = await probeMcpBridge({ env: { ...env, DODD_MCP_BRIDGE_PORT: String(server.address().port) }, tool: 'example', timeoutMs: 2000 });
  assert.deepEqual(result, { phase: 'tool', status: 'ok' });
  assert.ok(!JSON.stringify(result).includes(marker));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./mcp-status.mjs', import.meta.url)), '--tool', 'example'], { env: { ...process.env, ...env, DODD_MCP_BRIDGE_PORT: String(server.address().port) }, windowsHide: true });
  let output = ''; child.stdout.on('data', (chunk) => { output += chunk; }); child.stderr.on('data', (chunk) => { output += chunk; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(output), { phase: 'tool', status: 'ok' });
  assert.ok(!output.includes(marker));
} finally { server.closeAllConnections(); server.close(); }
const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./mcp-status.mjs', import.meta.url)), '--tool', marker, '--args-file', marker], { encoding: 'utf8', env });
assert.equal(cli.status, 1);
assert.ok(!`${cli.stdout}${cli.stderr}`.includes(marker));
console.log('MCP status probe: synthetic and loopback checks passed');
