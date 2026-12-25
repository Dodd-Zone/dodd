// A free port for a self-test that has to name one before its server binds it. A test that can bind the port
// itself uses listen(0) instead, and keeps it.
//
// The port comes from outside the OS dynamic (ephemeral) range. One taken with listen(0) and released is free for
// the OS to hand out again before the server under test binds it, to a test that runs beside it or to that server's
// own control port. This failed in CI more than once ("port-in-use", "bridge did not start"). Outside the range,
// only an explicit bind of the same number can take the port.
import fs from 'node:fs';
import net from 'node:net';
import { spawnSync } from '../../../packages/core-lib/src/child-process.mjs';

function dynamicPortRange() {
  const range = (lo, hi) => (lo > 0 && hi >= lo ? [lo, hi] : null);
  const read = (fn, fallback) => { try { return fn() ?? fallback; } catch { return fallback; } };
  if (process.platform === 'linux') {
    return read(() => range(...fs.readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').trim().split(/\s+/).map(Number)), [32768, 60999]);
  }
  if (process.platform === 'win32') {
    // "Start Port : N", "Number of Ports : M": the labels are localized, the values follow a colon.
    return read(() => {
      const [start, count] = [...spawnSync('netsh.exe', ['int', 'ipv4', 'show', 'dynamicport', 'tcp'], { encoding: 'utf8', windowsHide: true }).stdout.matchAll(/:\s*(\d+)/g)].map(m => Number(m[1]));
      return range(start, start + count - 1);
    }, [49152, 65535]);
  }
  if (process.platform === 'darwin') {
    return read(() => range(...spawnSync('sysctl', ['-n', 'net.inet.ip.portrange.first', 'net.inet.ip.portrange.last'], { encoding: 'utf8' }).stdout.trim().split(/\s+/).map(Number)), [49152, 65535]);
  }
  return [49152, 65535];
}
const [dynamicLow, dynamicHigh] = dynamicPortRange();
// Dodd's own, and the two whose MCP port (2 above) would be one of them.
const DODD_PORTS = [38470, 38471, 38472, 38473, 38474, 38475, 38476];
const pickedPorts = new Set();
const bindable = (port) => new Promise(resolve => {
  const s = net.createServer(); s.once('error', () => resolve(false)); s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});
// The ports outside the dynamic range, scanned in order from a random start. From 10081: fetch refuses some lower ones
// (10080 is the last), and known services use many of them. Not the last ones: Dodd derives further ports from the
// dashboard's (its MCP server listens a few numbers above it).
const outsidePorts = [];
for (let port = 10081; port <= 65000; port++) {
  if ((port < dynamicLow || port > dynamicHigh) && !DODD_PORTS.includes(port)) outsidePorts.push(port);
}
let warnedInside = false;
const ephemeralPort = () => new Promise(resolve => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const port = s.address().port; s.close(() => resolve(DODD_PORTS.includes(port) || pickedPorts.has(port) ? ephemeralPort() : port));
  });
});

/** A port on 127.0.0.1 that is free now, and that this process has not picked before. */
export async function freePort() {
  const offset = Math.floor(Math.random() * outsidePorts.length);
  for (let i = 0; i < outsidePorts.length; i++) {
    const port = outsidePorts[(offset + i) % outsidePorts.length];
    if (!pickedPorts.has(port) && await bindable(port)) { pickedPorts.add(port); return port; }
  }
  // No free port outside the range: the OS pick, which another program can take first.
  if (!warnedInside) console.log(`warning: no free port outside the dynamic range ${dynamicLow}-${dynamicHigh}; using OS-assigned fixture ports`);
  warnedInside = true;
  const port = await ephemeralPort(); pickedPorts.add(port); return port;
}

/** Several of them, all different. */
export async function freePorts(count) {
  const out = [];
  while (out.length < count) out.push(await freePort());
  return out;
}
