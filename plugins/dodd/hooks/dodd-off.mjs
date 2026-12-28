// One line at session start when Dodd doesn't run, for example after the computer was restarted: without it an
// agent only sees that its Dodd tools are missing. Asks the port once, on this computer; any doubt says nothing.
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DEFAULT_PORT = 38472;
const WAIT_MS = 300;

/** true: nothing listens there. A slow answer or any other error is no proof. */
function refused(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(WAIT_MS, () => done(false));
    socket.once("connect", () => done(false));
    socket.once("error", (e) => done(e.code === "ECONNREFUSED"));
  });
}

const read = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null; // not there, or not readable
  }
};
const isPort = (p) => Number.isInteger(p) && p > 0 && p < 65536;
const real = (p) => (process.platform === "win32" ? fs.realpathSync.native(p).toLowerCase() : fs.realpathSync.native(p));

/** The launcher's record speaks of a dashboard that this port check can't judge: one that is still starting, or of another system (WSL, a shared folder). */
function elsewhereOrStarting(ws, file, record) {
  if (typeof record?.workspace === "string") {
    const its = process.platform === "win32" ? record.workspace.toLowerCase() : record.workspace;
    if (its !== real(ws)) return true;
  }
  const pid = record?.owner?.pid;
  // A record from before the computer started names a process that is gone, whoever has its number now.
  if (!Number.isInteger(pid) || pid < 2 || fs.statSync(file).mtimeMs < Date.now() - os.uptime() * 1000) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code !== "ESRCH";
  }
}

/** The line, or "". Only for a workspace whose dashboard has run before, and never for a staging copy. */
export async function doddOffLine(ws) {
  try {
    const state = path.join(ws, ".dodd");
    const run = path.join(state, "run");
    if (!fs.existsSync(run) || fs.existsSync(path.join(state, "staging.json"))) return "";
    // The launcher's record is left after a crash, the supervisor's status after every stop. They can differ: ask both ports.
    const ownerFile = path.join(run, "dashboard-owner.json");
    const owner = read(ownerFile);
    if (elsewhereOrStarting(ws, ownerFile, owner)) return "";
    const ports = [owner?.port, read(path.join(run, "status.json"))?.roles?.web?.port].filter(isPort);
    if (!ports.length) ports.push(DEFAULT_PORT);
    if (!(await Promise.all(ports.map(refused))).every(Boolean)) return "";
    const [port] = ports;
    const start = `dodd start --background${port === DEFAULT_PORT ? "" : ` --port ${port}`} --ws "${ws}"`;
    return `Dodd is off: nothing answers on port ${port}. Tell the user once: \`${start}\` starts it; its tools come with a new session.`;
  } catch {
    return "";
  }
}
