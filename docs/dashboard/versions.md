# Versions and updates `/system?tab=versions`

The core and every pack in one list, and above it what an update needs from you. Opening it only reads files; it asks no server.

- **A row** has the installed version, the newest release and one state. **Not known** means that no check could tell: none has run, the last one couldn't reach the repository, or `git status`
  failed. **Not a release** names a tag that isn't on `main`. A release counts only as a `v*` tag on `main`.
- **Check for releases** runs the job `release-check`, also while jobs are paused.
- **The switch** turns a pack on or off on this computer (`packOverrides` in `.dodd/machine.yaml`). Settings and history of a pack that is off stay. The switch restarts
  its services and holds its jobs at once. A pack that was off when Dodd started begins with the next start. Runs missed while it was off are not caught up.
- **Update now** updates the core and every pack; **Update** on a row updates that pack alone. The staging dashboard has neither.
- **An open row** (`?pack=<id>`) has pages, jobs, folder, settings and the names of the pack's secrets, never their values, and why the pack doesn't run.
- **Origin**, in the open row of the core: what the installer found out about who built this release. It is checked (`gh` was signed in), only on GitHub's list of builds, or not checked, as after an
  install from a folder. A checkout has no such line.
- **Waiting for a release:** what `stage` has that the newest release lacks, as the last check found it.
- **Migrations waiting:** each with its command. What can't be read is named above the rows, with **Retry**.

## An update

The preview (`GET /api/install/update`) names what is in the way: changes that aren't committed, a missing pack, programs that hold files. The update then runs outside the dashboard, which stops and
comes back. How it works and goes back: [shipping.md](../shipping.md#the-update-transaction). A [module launch adapter](../configuration.md) may stop and start the dashboard in place of the launcher.

**The code can be installed while the restart failed.** The two are shown apart; **Retry restart** does only the second.

### One pack alone

`GET /api/install/update?only=<pack id>` gives the plan, `POST` with `{ "only": "<pack id>" }` runs it, and so does `update.mjs --only <pack id>`. The core and the other packs stay, and no migration runs.
The pack goes to its newest release that fits the installed core. When none fits, nothing is stopped and the message says why.

## Update history

The last release check, then every attempt, newest first: what changed, where it was started, how it ended and why. `node ops/scripts/update-status.mjs --ws <workspace> [--json]` prints the last outcome.

- An attempt counts as running for 30 minutes after its last step; after that it did not finish.
- The records are in `<state>/updates/` and `<state>/upgrades/`, each with a log and the versions before and after.
- `GET /api/install/history?limit=<1-100>` answers `{ rows, total, lastCheck, unread }`. A row is `{ id, at, by, kind, outcome, what, reason }`; `reason` is one of a few fixed sentences, so paths never show.
