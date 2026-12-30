---
type: Fixed
summary: "On macOS and Linux, when Dodd's main process is killed, the dashboard no longer goes on by itself and holds the port: it ends within a few seconds, and `dodd start` works again."
---

## What changed

- The web server of the dashboard ends with the process that started it, also when that one is killed, as the scheduler, the MCP server and the services of packs do already. That goes for a start with `DODD_SUPERVISOR=0` too.
- If it stays all the same, for example because it hangs: on macOS and Linux, after a normal start, `dodd status` says so instead of "ready", `dodd start` names the command, and `dodd stop` ends it, but only when it is certain that this Dodd started it. In every other case `dodd stop` stops nothing, as before.
- On Windows, and after a start with `DODD_SUPERVISOR=0`, Dodd can't prove that: a web server that stays there has to be ended by hand.
- On Linux a main process that was killed counts as ended also where nothing clears it away, as in a container whose first program doesn't. Until now `dodd start` went on saying that Dodd is starting.
- A web server that was left by an older version has to be ended by hand once.
