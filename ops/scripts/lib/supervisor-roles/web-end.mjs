// Loaded into the dashboard's web server with --import: it ends with the launcher that started it, as the scheduler, the
// pack services and the MCP server do. A launcher that is killed can't stop it, and it would go on holding the port.
// The end of the launcher, a kill too, closes the channel between the two: that is the sign.
//
// It ends this process and its own process group, nothing else, so exactly what a stop by the supervisor reaches. The mark
// makes sure that it works only in the process that the launcher started itself: it is taken out at once, so whatever Next
// or the dashboard starts doesn't have it. (next-project.mjs WEB_END gives both; the launcher has to give an IPC channel.)
import { spawnSync } from "../../../../packages/core-lib/src/child-process.mjs";

/** As long as the supervisor waits for a stop. */
const GRACE_MS = 5000;

const marked = process.env.DODD_ENDS_WITH_LAUNCHER === "1";
delete process.env.DODD_ENDS_WITH_LAUNCHER;
// Next hands its own arguments on to what it starts, in NODE_OPTIONS even to every program below it.
const at = process.execArgv.indexOf(import.meta.url);
if (at > 0) process.execArgv.splice(at - 1, 2);

if (marked && process.channel) {
  process.once("disconnect", end);
  process.channel.unref(); // it keeps nothing running that has nothing else to do
}

function end() {
  // Nobody reads the output any more. Next would log that error, into the same closed output, without end.
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => {});
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(process.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    process.exit(1);
  }
  const signal = (name) => {
    try {
      process.kill(-process.pid, name); // the group that this process leads; there is none in a start without supervisor
    } catch {
      process.kill(process.pid, name);
    }
  };
  setTimeout(() => signal("SIGKILL"), GRACE_MS);
  signal("SIGTERM");
}
