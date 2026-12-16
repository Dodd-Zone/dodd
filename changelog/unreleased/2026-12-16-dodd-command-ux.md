---
type: Added
summary: "dodd stop, a printed dodd update outcome, no leftover window after an update on Windows, an MCP port that moves with dodd start --port, pack installs on a fresh org, and native SQLite repaired at setup"
---

## What changed
- **`dodd stop`** stops this workspace's dashboard on the selected port (`--port <n>` or
  `DODD_DASHBOARD_PORT`) with the same ownership checks as `dodd start`, and says when nothing
  listens there or when the workspace's dashboard runs on another port. In a staging copy it runs
  the new `staging.mjs stop`; a pack launch adapter gets its own `stop`. It is in
  `action-registry.json` and the capability catalog.
- **`dodd update` prints its outcome:** where the log is when it begins; at the end the state,
  what moved (`core 0.61.0 -> 0.61.1`), the core folder now in use (and the previous one), the log,
  and how to roll back (`dodd stop`, `dodd rollback --yes`, `dodd start`, with `--port` when it is
  not 38472). Early exits (up to date, blocked, preflight or prepare failed) print their reason too.
- **Windows:** after `dodd update` the dashboard restarts in a minimised window that closes when the
  dashboard stops. Before, `start.bat` reopened itself under `cmd /k`, and each update left an
  empty console window behind.
- **A second install on another port gets its own MCP port:** `dodd start|open|update --port <n>`
  sets `DODD_MCP_PORT` to `<n> + 2` when it is unset (never onto 38472–38475 or outside
  1024–65535), and that install's supervisor runs the MCP server there. `dodd doctor --port <n>`
  probes the same port instead of the default install's 38474. A staging copy or a test dashboard
  on another port still runs none.
- **Pack installs on a fresh org:** `dodd packs install <id> --yes` (and so `setup --packs`) failed with
  `ENOENT … symlink … <org>/packages/<repo>` when `<org>/packages` did not exist yet. Every link the
  update transaction makes now creates its folder first (`lib/update-transaction.mjs`).
- **`dodd packs add|install` refuse only for a dashboard of this org:** this workspace's, another
  workspace's in the same org (it loads the same `<org>/packages`), or a listener that does not say
  which workspace it serves. A dashboard of another org's workspace on that port (another install on
  38472, say) no longer stops setup's pack install.
- **Native SQLite on a Node the release was not built with:** setup now runs `ensure-native` after
  installing a release artifact, so `dodd doctor` no longer fails on better-sqlite3 before the first
  `dodd start` (Node 26 with a release built on Node 24). Setup and `dodd start` record the replaced
  binary's digest in the install receipt's `repaired`, as the core's own artifact install does, so
  the folder still verifies (`lib/native-repair.mjs`). Only a change ensure-native made in that run
  is recorded, and only over the release's own binary or a recorded repair. A failed repair only
  warns, with the command to run.
- **A refused rollback is not reported as done:** when `upgrade.mjs --phase rollback` exits non-zero and
  the transaction is still unfinished (for example `busy`: another installer holds
  `versions/.install.lock`), `dodd update` says nothing was rolled back, does not build or start the
  release that failed as if it were the previous one, and names `upgrade.mjs --recover` to run once the
  other installer finishes. The same check covers abandoning a prepared transaction before the switch.
- Docs: `dodd update --from <folder>` works; a `--from` folder may hold `<tarball>.sha256`
  instead of `SHA256SUMS`; `build-artifact.mjs --allow-local-paths` for a local test; setup has no
  `--port` (use `--no-start`, then `dodd start --port`).

## Upgrade steps
- **Optional:** a second install started with `dodd start --port <n>` now serves MCP on `<n> + 2`.
  To point Claude Code, Codex or Antigravity sessions at it, run that harness's sync with
  `DODD_MCP_PORT=<n + 2>`; the registration is per user, not per install.
- **Verify:** `dodd stop --port <n>` prints `Stopped the Dodd dashboard on port <n>` or
  `Nothing listens on port <n>`.
