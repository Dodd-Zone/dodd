# Maintenance

Checking, updating, backing up, moving and repairing an install. The last part, [Tests and CI](#tests-and-ci), is for people who change Dodd.

## Checking an install

```sh
dodd doctor                                              # the quick check
node ops/scripts/doctor.mjs --ws <workspace>             # the full one, in the core's folder
```

It changes nothing. Each row is `ok`, `info`, `WARN` (works, fix it), `FAIL` (broken, exit code 1) or `skip` (could not be checked), with the fix. It looks at
the tools, the core and its packs, the workspace's files and content, Claude Code, Codex and Antigravity, lessons, private state and pending migrations.
`dodd doctor` leaves out the three slow checks: job definitions, lessons, and whether Claude Code may load the workspace's imports. The full one makes them, and only it
takes `--fetch`, which looks for newer releases first. `--json` is for programs, `--port <n>` for a dashboard on another port.

Run it after you edit the workspace by hand, or when a `dodd:*` skill looks wrong. More places to look:

| What | Where |
| --- | --- |
| Failing jobs | System > Jobs |
| Broken links, missions without a status, incomplete session logs | Knowledge > Health |
| What is private and what a backup carries | `node ops/scripts/state-inventory.mjs --ws <workspace>` |

## Updating

```sh
dodd update --check          # what would change and what blocks it
dodd update                  # the newest release; restarts the dashboard
dodd update --from <folder>  # the same, from downloaded files
dodd stop
dodd rollback                # what going back would do
dodd rollback --yes          # go back to the core, packs and pack lock before the last update
dodd start --background
```

**Update now** on System > Versions and updates does the same as `dodd update`. [shipping.md](shipping.md#upgrading) tells what happens inside.

- **A mistyped option or command does nothing:** `dodd` says what it doesn't know, prints the help and ends with exit code 2.
  `dodd <command> --help` lists a command's options.
- **A rollback leaves migrations applied,** unless you add `--revert-migrations`. Without it the workspace keeps the newer copy of [Dodd's rules](setup.md#dodds-rules-and-updates).
- **The dashboard on another port:** `dodd rollback` finds it, refuses while it runs, and names the port. Stop it with `dodd stop --port <n>`.
  One started without Dodd's launcher (plain `next start`) is not found: add `--port <n>` yourself.
- **Something blocks it (Windows):** a program runs from a folder that must be replaced. The message names it; close it and try again.
- **A release without a build for your system is not offered.** `dodd update` then says "Up to date". A release lacks the builds for Macs only when it was published without them; its text on GitHub then says so.
- **Packs need Git.** Without Git, `dodd update` leaves the packs as they are and does not say so.
- **The plugin:** Claude Code reads it from the core's folder when that folder is its marketplace: start a new session after an update. If
  `claude plugin list` shows no "Read from" line for it, Claude Code uses a copy: run `claude plugin update dodd@dodd --scope <scope>` for new skills,
  for the scopes `project` and `local` in the project's folder (the same for `dodd-maintainer@dodd`, if you use it).
- **Open sessions** keep the tools they loaded. Start a new one for new tools.
- **Another version:** stop the dashboard, then `node <core>/ops/scripts/upgrade.mjs --ws <workspace> --to <version>`.
- **From a clone to downloaded releases:** the same with `--dist artifact`, in the versions layout only (first `versions.mjs adopt --ws <workspace> --yes`). The clone stays as the previous release, so a rollback works.
- **After you changed the Node version:** `node ops/scripts/ensure-native.mjs`. In a release it records the SQLite file it put in, and `dodd doctor` reports any other.

## Backups

Keep `content/`, `dodd.config.yaml`, `content.yaml`, `.env`, `CLAUDE.md` and `.claude/settings.json`. Git can hold all but `.env`.

The private state in `.dodd/` (questions, run history, approvals) is not in Git. Stop Dodd, then:

```sh
node ops/scripts/state-backup.mjs plan    --ws <workspace>        # what it would carry
node ops/scripts/state-backup.mjs create  <folder> --ws <workspace>
node ops/scripts/state-backup.mjs verify  <folder>
node ops/scripts/state-backup.mjs restore <folder> --ws <workspace>
```

- The backup is private text without encryption. Put it outside the workspace, on a disk you trust. `verify` finds damage, not a change made on purpose.
  Keep it like `.env`: it can hold credentials, such as a tunnel token. On Windows it gets the permissions of its folder, so put it in your user profile; other users can often read a
  folder at the top of another drive.
- `restore` never overwrites. It wants a workspace without private state and checks the whole backup before it writes.
- **Private state is there already:** `restore --merge` adds only the files that are missing. What you deleted since the backup comes back. If one file here differs from the backup, it
  names the file and restores nothing.
- **It stopped halfway:** run the same restore again. If the backup is lost, `abandon-restore --ws <workspace>` ends it, but keeps the files that were already restored:
  check them, or empty `.dodd/` before another restore. `create` refuses until you did one of the two.
- **"Nested copies":** an old full copy of a workspace lies inside `.dodd/`. Choose `--include-nested-copies` or `--exclude-nested-copies`.
- **Links** are not followed. Replace a link with a real folder, or pass `--allow-links` to go on without it.
- Answers to a task's questions are in `content/`. Answers to jobs and sessions are only in this backup.

## Moving folders

Claude Code and Codex remember sessions by their folder, so don't rename a workspace, core or pack by hand:

```sh
node <core>/ops/scripts/move-workspace.mjs --move "<old>=<new>" [--move …]                     # shows what would change
node <core>/ops/scripts/move-workspace.mjs --move "<old>=<new>" [--move …] --apply --install
```

`--install` is for clones and refuses an installed release: move only the workspace with the script, and install the release again at the new place
(`dodd setup --org <new org>`).

Close Claude Code, its desktop app, Codex and the dashboard first, and run it from a terminal outside those folders. It moves the folders and corrects every
record: sessions, settings, launchers, packages, Git worktrees. It backs up each file it edits and prints the `--rollback` command. `--junction "<old>"`
leaves a link at the old path. `--rollback` refuses while one of these programs runs. A file that changed since the move is kept beside it as
`<name>.changed-since-move-<time>`. If something that was moved is gone, nothing changes and its place is named: put it there again, or make an empty one. In the desktop app, open the new folder with the folder picker, not from the recent list.

**Into the org layout:** to bring a workspace, a core and packs from different places under one folder, list each one in a single run:
`--move "<old core>=<org>/dodd-core" --move "<old workspace>=<org>/dodd"`.

## Moving content

To move something inside `content/`, for example a session to another mission:

```sh
node <core>/ops/scripts/move-content.mjs --ws <workspace> --move "missions/a/sessions/x=missions/b/sessions/x"
```

Without `--apply` it only shows the plan. With it, stop the dashboard first; links, tasks and queues are corrected, and
`--rollback <state>/content-moves/<time>/manifest.json` undoes it. A file it would
have to rewrite that isn't UTF-8 is named, and nothing moves until it is. Reports in `ops-runs/` are never rewritten. The undo
also needs a stopped dashboard. A file that you changed since the move is kept beside the one that comes back, as
`<name>.changed-since-move-<time>` (a very long name is cut). For a move made by an older version, every file that it
rewrote is kept once. If the folder has moved on since, undo that later move first.

## Old workspace layouts

`doctor` says `old layout` or `not in the Library`:

| It found | Do |
| --- | --- |
| `missions/active/`, `draft/`, `complete/` | Missions are flat; the status is in the README's frontmatter |
| A `sessions/` folder outside a mission | Move each session under its mission |
| `meta`, `labs`, `intel` | Move what you keep into a mission |
| Content or code at the workspace's top | Content into `content/`, code into the core |
| `scheduled_runs/`, `ops/schedules/` | Old job state; not read any more |

## Cleaning up

Run logs are never deleted by themselves. In PowerShell:

```powershell
Get-ChildItem <workspace>\.dodd\jobs\logs -Recurse -Filter *.log | Where-Object LastWriteTime -lt (Get-Date).AddDays(-60) | Remove-Item
```

Elsewhere: `find <workspace>/.dodd/jobs/logs -name "*.log" -mtime +60 -delete`. [architecture.md](architecture.md#machine-state-dodd) says what else you may
delete.

### Scratch folders

Throwaway work goes under `<temp>/dodd-scratch/`, never beside your projects:

```sh
DIR=$(node ops/scripts/scratch.mjs new <label> [--keep-until 12h])
node ops/scripts/scratch.mjs rm "$DIR"
node ops/scripts/scratch-sweep.mjs            # what a crash left behind; --apply removes it
```

`rm` refuses before the time of `--keep-until` (24 hours unless set), except from the shell that made the folder; `--force` removes it all the same.
In a script use `createScratch(label)` from `lib/scratch.mjs`: it removes the folder when the process ends.

## Committing workspace content

Only if your workspace is a Git repository on `main`; on another branch the script names the command to get there. Nothing commits by itself. `commit-content.mjs` is the one script that does, called at the end of a
session log or by the workspace automation pack's `content-commit` job (off by default).

```sh
node ops/scripts/commit-content.mjs --paths <path> [<path> …] [--task T-0042]     # commits locally
node ops/scripts/commit-content.mjs --machine --push --dry-run                   # what a job would commit and push
```

- It commits only the paths you name, or with `--machine` all of `content/` and `profiles/`. What another session staged stays staged.
  `--machine` leaves files changed in the last 10 minutes (`--quiet-minutes`), and new ones in `_parts/`, `_tools/` or named `*.tmp`.
- It scans for keys first and commits nothing if it finds one. `--machine` leaves out only the file with the key, or a link to another place, and
  commits the rest. It then still ends with an error that names the file, and pushes nothing until that is repaired.
  A link in place of `content` or `profiles` itself, or hundreds of links, still stop the whole run.
- It does not look for mail addresses or names: check before you publish a workspace.
- It pushes only with `--push`, only its own commits that pass the same scan, and never with force. If the remote moved, it rebases once, and only
  in a clean folder. Else it says what blocks it.
- `.dodd/commit-content.jsonl` lists what it committed and pushed.
- When it stops a `--push` on purpose, [Overview](dashboard/overview.md) says why until the next good push, also one by hand from this folder, or until
  the job runs with its push switched off. "Let Dodd push" there means the job, or `commit-content.mjs --machine --push`: `git push` by hand skips the
  scan for keys.
- When a `--push` fails, Overview says so in the same place: at once if the sign-in or the right to write is missing; if there is no network, or for
  another reason, once pushes have failed for 3 hours or more with no good one between. A single failure of that kind is only in the output, or in
  the log of the job. Neither place shows what Git said, as that can hold an address with a login.
- When the sign-in is missing or refused, Dodd can push again once `git push --dry-run origin main` in the workspace folder works without asking:
  - "Authentication failed" at the first try: run it once more. Git has dropped the old sign-in and asks for a new one now.
  - It fails and never asks: renew the sign-in where it is kept, with `gh auth login` for the GitHub CLI, or in the address of the remote.
  - It asks for a password every time: Git doesn't keep it. Set up a credential helper (`git help credentials`).
  - An address with SSH: the remote has to know your key. If the key has a passphrase, load it with `ssh-add` where Dodd runs.

## Troubleshooting

### "Could not locate the bindings file" (better-sqlite3)

System > Jobs is empty and the scheduler does not start. Run `node ops/scripts/ensure-native.mjs` in the core. It needs network access. A download that fails
for a passing reason is tried three times, a "not found" (404) once more; after about two minutes at the latest it gives up and says why. `dodd setup`, a
restart and the update of a release say the same reason. `pnpm rebuild` does not help: only this script fetches the file, and only one whose SHA-256 is in
`ops/scripts/lib/native-sums.mjs` (Node 24 to 26).

### The dashboard will not start: port 38472 in use

- `dodd status` shows what runs for this workspace, `dodd logs` what a background start printed.
- Another Dodd: `dodd stop`, or use another port with `dodd start --port <n>`.
- Dodd's main process was killed: the dashboard ends by itself within a few seconds, then `dodd start` works. If it stays, `dodd stop` ends it on macOS
  and Linux after a normal start. On Windows, after a start with `DODD_SUPERVISOR=0`, or when `dodd stop` refuses, end the process that holds the port
  (`netstat -ano | findstr 38472` on Windows, `lsof -i :38472` elsewhere).
- Another program: find it with `netstat -ano | findstr 38472` on Windows, `lsof -i :38472` elsewhere.
- A Dodd MCP server: Dodd's own services want the same port. `DODD_DASHBOARD_PORT` moves the dashboard, `DODD_MCP_PORT` the MCP server, `DODD_MCP_BRIDGE_PORT` the bridge. The message names the two.

### Dodd says that another process holds a lock

A lock whose process has certainly ended is taken over by itself. Where that isn't certain, it stays, and the message names the file, the process where it is known,
and when it is safe to delete it: when that process isn't Dodd, and no Dodd runs on another computer or in another container that shares the folder.
Leave everything else in `.dodd/updates/` where it is: it holds the way back.

### A `dodd` command says `unreadable-workspace-config`

`dodd.config.yaml` has a mistake, often in the spaces at the start of a line. `dodd doctor` names the line. `dodd stop`,
`dodd status` and `dodd rollback` work all the same; the others wait until it is repaired. So do `stop` and
`status` where a pack's launch adapter starts Dodd.

### An update stopped halfway, or the next one says `txn-pending`

`dodd doctor` names the unfinished update and prints the command. With Dodd stopped (`dodd stop`), from any folder:

```sh
node <org>/dodd-core/ops/scripts/upgrade.mjs --recover --ws <workspace>          # what it would do
node <org>/dodd-core/ops/scripts/upgrade.mjs --recover --ws <workspace> --yes    # goes back to the version before
dodd start --background
```

The log is in `.dodd/updates/`. When the folder of the core is gone, or a file changed in between: [shipping.md](shipping.md#the-update-transaction).

### Jobs do not run

1. Is Dodd running? Nothing fires while it is stopped, for example after a restart of the computer.
2. Does System > Jobs show a banner: scheduler off, on standby, or paused?
3. Is the job on? A broken `dodd.config.yaml` turns all Claude jobs off.
4. Does it say "Runs elsewhere"? Then this scheduler doesn't start it.
5. Is it new? Restart the dashboard.

`jobs plan` ([the command line of the jobs](jobs.md#cli)) says for each job what a start would do, and why.

### A job fails or is degraded

Its page on System > Jobs has the log.

- **Degraded:** Claude asked for a tool that the job does not allow. Add the capability or change the prompt ([jobs.md](jobs.md)).
- **It fails before Claude starts:** a `{{…}}` without a value. The log names it.
- **`SELF_SIGNED_CERT_IN_CHAIN`:** behind a company proxy, add `--use-system-ca` to the job's `exec.args`.
- **Stuck as running:** the next start of Dodd marks it interrupted. It is not repeated.

### System > Jobs says that dodd.config.yaml can't be used

The message has the key, or the line of a YAML error. Until the file is corrected no agent job runs, also not by hand. Usual causes: a tab, `job:` in place of `jobs:`, or the old `org:` key.

### Inbound is empty or stale

GitHub: run `gh auth status`. The first load can take some seconds. Other sources come from their packs: check the pack's job and its keys in `.env`.

### The MCP server does not connect

`claude mcp list` shows it. Dodd must run. If `DODD_HOME` is missing or names a folder without `content/`, register it again
([setup.md](setup.md)).

### The Sessions page is empty or slow

It reads `~/.claude/projects/` and `~/.codex/sessions/`, or the folders in `CLAUDE_CONFIG_DIR` and `CODEX_HOME`: the dashboard must have the same values
as your agents. Sessions that agents and jobs started are under **Started by**. The first search builds an index.

### Pages are slow

The first load after a start is slower. Start with `DODD_PERF=1` to see each load's time in the log.

### A task or note edit says it changed elsewhere

Something else saved first. The page has loaded the new version; make your change again.

## Tests and CI

`node ops/scripts/ci-local.mjs --changed` runs what GitHub would run for your changes ([shipping.md](shipping.md#targeted-local-checks)). By hand:

```sh
pnpm -r typecheck
pnpm --filter @dodd/<package> selftest
node ops/scripts/<name>.selftest.mjs
```

All tests use temporary folders, start no real job and cost no tokens. A typecheck uses TypeScript 7 (`typescript-7`); version 5 stays because Next
needs it as a library. At most two packages build at once; `TURBO_CONCURRENCY=6` raises it.

- **A new dashboard test** is only a file, `*.selftest.ts`; its first line can say what it needs (`// @selftest react-server`).
- **The band of the plugin** is not in CI: `claude plugin test plugins/dodd` and `claude plugin validate plugins/dodd`.
- **Browser tests:** [dashboard/tests.md](dashboard/tests.md).

### CI cost and the runner

GitHub's own runners are free for public repositories. A private fork has a monthly allowance, and a macOS minute counts about ten times.

- `.github/path-map.json` maps paths to test groups. A changed path that no rule names runs everything. Only documentation runs almost nothing.
  `.env.example`, `CLAUDE.core.md` and `Codex.core.md` run only the group `scripts`.
- **A pull request runs only the tests nearest to its change:** for each changed file about four minutes of browser specs, side by side, and a minute of self-tests, and up to a minute more of quick self-tests that import a user of the file themselves. A changed or new test runs, and so do
  the quick self-tests that read the source itself. The log of the job `leak-scan` names each chosen test with its reason; `node ops/scripts/ci-select.mjs --files <a>,<b>` shows it here.
- **A doubt runs every test:** a code file that no test is known to use, a self-test that nobody starts, a file of the root that is no text (`.env.example` counts as one), the workflows, the choice itself (`ops/scripts/lib/ci-tests.mjs`).
- **The merge queue always runs every test, so a green pull request is not a full run.** Replayed on 353 failed runs with 236 real failures: 125 ran everything. Of the 111 with a choice, 34 left out at least
  one real failure, and 12 (11%) would have been green on the pull request. The merge queue catches all of them.
- A new push to a pull request cancels its older run.
- Never add a self-hosted runner to a public repository: a pull request from a fork would run its code there.

### Hostile-input harness

`node ops/scripts/hostile-harness.mjs` runs commands against awkward folder names, links and text that looks like keys. Run it when you change how a path or a
configuration value is read or printed. To cover a new command, add a case in the same file.

### Entry-point smoke

`node ops/scripts/entry-smoke.mjs` starts each command, hook and tool server in a throwaway workspace; `--entry <path>` starts one. A new
script needs a line in `lib/entry-smoke-specs.mjs`, or in its `SKIPPED` list with a reason.

## Leak scan

`node ops/scripts/leak-scan.mjs` reads the tracked files for keys, mail addresses, personal paths and your own private words. Before a push use `--push`
([shipping.md](shipping.md#the-scan-before-a-push)).
