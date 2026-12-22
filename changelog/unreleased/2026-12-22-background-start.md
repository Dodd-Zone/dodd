---
type: Added
summary: "Run Dodd without a terminal: `dodd start --background` and `dodd logs` — works with every launch strategy, a pack's launch adapter included."
---

## What changed
- `dodd start --background` (`-d`) returns once this workspace's dashboard answers as itself, so the terminal can be closed. On Windows, a program that ends everything it has started (an agent session, some automation tools) still ends Dodd too: docs/setup.md, "In the background", says how to start it from there. It shows no console window on Windows. A start that fails or times out (`--timeout <seconds>`, ten minutes by default) returns non-zero with the last lines of its log and leaves nothing running.
- The log is `<workspace>/.dodd/logs/dodd-YYYY-MM-DD.log`: 5 MB a file, the newest 10 kept, secrets masked before a line is written (a doubtful value is hidden rather than kept). `dodd logs [-f] [--lines <n>] [--component <name>]` reads it; `--component` needs the stock launcher.
- `dodd stop` also ends a background start, including one whose dashboard never came up.
- **Changed:** `dodd start` while this workspace's dashboard runs now says so, with its address, and starts nothing (exit 0). It used to stop the dashboard and start it again. `dodd start --restart` does that now, for launch adapters too. Another program or another workspace on the port has its own message.

## Upgrade steps
- **After:** if you restart Dodd by running `start.bat` or `dodd start` again, run `dodd start --restart` instead. 0.64 does not know `--restart` and `--background` and refuses them, so change such a script back if you go back.
- **Optional:** `dodd start --background --restart` moves a running dashboard into the background.
- **Verify:** `dodd start --background --restart`, close the terminal, then `dodd logs` in a new one.
