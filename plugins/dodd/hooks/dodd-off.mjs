// One line at session start when Dodd doesn't run, for example after the computer was restarted: without it an
// agent only sees that its Dodd tools are missing. Asks the port once, on this computer; any doubt says nothing.
import fs from "node:fs";
import net from "node:net";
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

/** The port the dashboard had: from the launcher's record (left after a crash), the supervisor's status, else the default one. */
function portOf(run) {
  for (const [file, pick] of [["dashboard-owner.json", (r) => r.port], ["status.json", (r) => r.roles?.web?.port]]) {
    try {
      const port = pick(JSON.parse(fs.readFileSync(path.join(run, file), "utf8")));
      if (Number.isInteger(port) && port > 0 && port < 65536) return port;
    } catch {
      /* not there, or not readable */
    }
  }
  return DEFAULT_PORT;
}

/** The line, or "". Only for a workspace whose dashboard has run before, and never for a staging copy. */
export async function doddOffLine(ws) {
  try {
    const state = path.join(ws, ".dodd");
    const run = path.join(state, "run");
    if (!fs.existsSync(run) || fs.existsSync(path.join(state, "staging.json"))) return "";
    const port = portOf(run);
    if (!(await refused(port))) return "";
    const start = `dodd start --background${port === DEFAULT_PORT ? "" : ` --port ${port}`}`;
    return `Dodd is off: nothing answers on port ${port}, so this session has no Dodd tools. Tell the user once: \`${start}\` starts it, and a new session then has the tools.`;
  } catch {
    return "";
  }
}
