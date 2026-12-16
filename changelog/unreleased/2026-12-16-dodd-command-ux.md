---
type: Added
summary: "dodd stop, a printed dodd update outcome, no leftover window after an update on Windows, an MCP port that moves with dodd start --port, pack installs on a fresh org, and native SQLite repaired at setup"
---

## What changed
- **`dodd stop`** stops this workspace's dashboard on the selected port (`--port <n>` or
  `DODD_DASHBOARD_PORT`) with the same ownership checks as `dodd start`, and says when nothing
  listens there (then it stops nothing, not even pack services) or when the workspace's dashboard runs
  on another port. In a staging copy it runs
  the new `staging.mjs stop`; a pack launch adapter gets its own `stop`. It is in
  `action-registry.json` and the capability catalog.
- **`dodd update` prints its outcome:** where the log is when it begins; at the end the state,
  what moved (`core 0.61.0 -> 0.61.1`), the core folder now in use (and the previous one), the log,
  and how to roll back (`dodd stop`, `dodd rollback --yes`, `dodd start`, with `--port` when it is
  not 38472). Early exits (up to date, blocked, preflight or prepare failed) print their reason too.
- **Windows:** after `dodd update` the dashboard restarts in a minimised window that closes when the
  dashboard stops. Before, `start.bat` reopened itself under `cmd /k`, and each update left an
  empty console window behind. On every platform the restart's output goes to
  `<ws>/.dodd/updates/<time>-restart-<n>.log`, one file per attempt (a slow first attempt keeps its
  file open; the next never writes to it), named when the start fails; the newest 10 are kept.
- `stop-running.mjs` leaves this workspace's pack services running while its dashboard listens on
  another port, as it already did its dashboard extensions.
- **A second install on another port gets its own MCP port:** `dodd start|open|update --port <n>`
  sets `DODD_MCP_PORT` to `<n> + 2` (or keeps one set explicitly, outside 38472–38475) and binds it
  to that dashboard with `DODD_MCP_PORT_FOR`, and that install's supervisor runs the MCP server
  there. A port bound to another install's dashboard (inherited from its environment) is ignored.
  With none (`<n> + 2` on 38472–38475 or out of range), the plan and doctor say `none`. The
  launchers, doctor and the plan all use the same planning (`plannedMcpPort`); the default install binds
  `DODD_MCP_PORT_FOR=38472` too; ports are decimal only.
  `dodd doctor --port <n>` probes the same port instead of the default install's 38474. A staging
  copy or a test dashboard on another port still runs none.
- **Pack installs on a fresh org:** `dodd packs install <id> --yes` (and so `setup --packs`) failed with
  `ENOENT … symlink … <org>/packages/<repo>` when `<org>/packages` did not exist yet. Every link the
  update transaction makes now creates its folder first (`lib/update-transaction.mjs`).
- **`dodd packs add|install` refuse only for a dashboard of this org:** this workspace's, another
  workspace's in the same org (it loads the same `<org>/packages`), or a listener that does not say
  which workspace it serves through a Dodd config path; also a dashboard a workspace of this org has
  claimed on another port. A dashboard of another org's workspace on that port (another install on
  38472, say) no longer stops setup's pack install. `--port` is validated.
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
  other installer finishes. A rollback that stopped part-way (`rolling-back`) starts nothing either; one
  that left only files a migration changed (`rollback-incomplete`) starts the previous release and names
  `--recover --keep-changes`. The same check covers abandoning a prepared transaction before the switch.
  A failed finalize is said, with the `--recover` that finishes it; a failed `--restart-only` says
  "Restart failed".
- Docs: `dodd update --from <folder>` works; a `--from` folder may hold `<tarball>.sha256`
  instead of `SHA256SUMS`; `build-artifact.mjs --allow-local-paths` for a local test; setup has no
  `--port` (use `--no-start`, then `dodd start --port`).

## Upgrade steps
- **Optional:** a second install started with `dodd start --port <n>` now serves MCP on `<n> + 2`.
  To point Claude Code, Codex or Antigravity sessions at it, run that harness's sync with
  `DODD_MCP_PORT=<n + 2>`; the registration is per user, not per install.
- **Verify:** `dodd stop --port <n>` prints `Stopped the Dodd dashboard on port <n>` or
  `Nothing listens on port <n>`.
