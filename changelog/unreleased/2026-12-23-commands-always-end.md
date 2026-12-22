---
type: Fixed
summary: "On Linux, a rollback or an update no longer hangs after its result is printed — a fault in Node could stop it at its end on a busy machine."
---

## What changed
- `versions.mjs`, `upgrade.mjs` and `update.mjs` run without V8's background compile threads (`--no-concurrent-recompilation --no-concurrent-sparkplug`). At the end of a process Node waits for these threads, and they could wait for Node at the same moment (nodejs/node#54918). Nothing was lost when it happened: the work was done by then.
- On Linux and macOS a command started without these options starts itself again in place, with the same process id, before it does anything. Texts and exit codes are the same. Windows is unchanged, and so are the `dodd` wrapper and the helpers an update starts.
- The update acceptance saves the states of the threads (`logs/stall-<pid>.txt`) when a command doesn't end on Linux.
