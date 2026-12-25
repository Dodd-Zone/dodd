# Maintenance

## Health checks

| Check | How |
| --- | --- |
| The whole install | `node ops/scripts/doctor.mjs --ws <workspace>` ("Checking an install", below) |
| Jobs | System > Jobs: `?status=failing` lists the failing ones, and a definition that can't be used is named above the list. Overview shows failing jobs. |
| Content | `/library/health`: broken links, missions without a status, incomplete session logs, old unread reports, old inbox notes. |
| Config | System > Jobs shows a banner when `dodd.config.yaml` is broken. The Library shows one when `content.yaml` is invalid. The nav warns about unknown `display.pages` ids. |
| Job definitions | `pnpm --filter @dodd/job-config validate` |
| A change left the jobs alone | `pnpm --filter @dodd/jobs jobs snapshot --out before.json` before it, `... jobs parity before.json` after: every difference in a job's invocation, allowed tools, rendered prompt (hashed), enabled or schedule. Line endings, slashes, paths and the date are normalised. |
| A Jira description from markdown | `node ops/scripts/jira-markdown.mjs <file.md> [--out f] [--drop-code]`: removes backticks from link labels, rewrites table cells that start with `0.`/`1.`, shortens SHAs, and exits 1 over the ~31K budget. Jira's import loses those otherwise; re-fetch the issue afterwards to check the round trip. |
| Token use per session | `node ops/scripts/session-usage.mjs --ws <workspace> [--days 14] [--session <id>] [--json]`: API calls, input, cache-write, cache-read and output tokens per session from Claude Code's transcripts, a weighted total (cache read 0.1, output 5, input 1), and what the Stop-hook continuations cost. Subagent transcripts are not counted. |
| MEMORY.md size | `doctor.mjs` warns when the workspace's `MEMORY.md` is over 6,000 chars (`DODD_MEMORY_BUDGET`); it loads whole into every session and subagent. Move narrow entries to lessons with `lessons.mjs migrate memory <file>`. |
| Installed Claude plugin | Claude Code keeps a cached copy of the `dodd` plugin. Its skills, agents, hook list (`hooks.json`) and `run-hook.mjs` come from that copy, so a core upgrade changes them only after `claude plugin update dodd@dodd --scope <scope>`. The hook code itself runs from the core ([Where the hooks run](lessons.md#where-the-hooks-run)). `doctor.mjs` reads `installed_plugins.json` in `CLAUDE_CONFIG_DIR` (else `~/.claude`) and warns, as `dodd plugin version`, when the installed version differs from `plugins/dodd/.claude-plugin/plugin.json`, or the version matches but the hooks (`hooks/` and `run-hook.mjs`) do not; the warning carries the update command. It never writes, and skips the check when no version can be read. |
| Frontmatter language | The dashboard and the tools parse only YAML and JSON frontmatter (S-01). `doctor.mjs` warns, as `frontmatter language`, for each `.md` under `content/` that opens with `---js`, `---javascript`, `---coffee` or another language, naming the file; change its opening line to `---` (YAML) or move the file. |
| Lessons vs the old READMEs | `node ops/scripts/lessons.mjs migrate coverage`: which known-issues rows and gotchas no lesson covers yet; the READMEs can be generated from lessons only when none is left. |
| Entry points | `node ops/scripts/entry-smoke.mjs --base origin/stage` ("Entry-point smoke", below): every CLI, hook and MCP entry point the diff can reach, run for real in a temporary workspace. |
| Upgrade and rollback | `node ops/scripts/update-acceptance.mjs --faults` (docs/shipping.md, "Upgrade and rollback fault injection"): the update transaction under injected disk faults, a missing history, a damaged previous release and a machine without git or pnpm. |
| Paths and secrets | `node ops/scripts/hostile-harness.mjs` ("Hostile-input harness", below): the commands that take a path or print configuration, run against awkward folder names, junctions and secret-shaped values. |
| Code | `pnpm -r typecheck` and the self-tests, below. |

Every `typecheck` script checks with TypeScript 7, installed as `typescript-7`.
`typescript` stays version 5: Next and `scripts/typecheck.mjs` use it as a
library, which the main entry of 7 does not offer. Both packages have a `tsc`, so
a script names the path of 7's and never a bare `tsc`.

The standalone dashboard typecheck generates Next.js route types for the current
source in a temporary directory. It works before the first dashboard build and
while a dev server uses a build directory. Next's dev and build commands manage
their own output and editor declarations.
On POSIX, Ctrl+C or SIGTERM waits for the active check process to stop before
removing its temporary directory. Windows console Ctrl+C uses the same
cleanup when Node receives the event. Force-killing the wrapper can leave its
directory behind.

Several agents often typecheck on one machine, so the root `turbo run` scripts (`pnpm typecheck`, `pnpm build`) run at most 2 tasks at a time (`concurrency` in `turbo.json`, instead of turbo's 10). Raise it for one run with `TURBO_CONCURRENCY=6 pnpm typecheck` or `pnpm typecheck --concurrency=6`. The package `tsconfig.json` files keep a TypeScript incremental cache in `node_modules/.cache/tsc/`, so a repeat `tsc --noEmit` only rechecks what changed; delete that folder to force a full check. `pnpm -r typecheck` is pnpm's own runner: the cap of 2 does not apply to it, and it runs up to 8 at a time (`workspace-concurrency=8` in the repository's `.npmrc`).

Self-tests (all hermetic: temp folders, no real jobs, no tokens):

```bash
pnpm --filter @dodd/run-state selftest
pnpm --filter @dodd/claude-runner selftest
pnpm --filter @dodd/jobs selftest
pnpm --filter @dodd/tasks selftest
pnpm --filter @dodd/view-kit selftest   # CI runs it in ops/scripts/ci-parallel-selftests.mjs
pnpm --filter @dodd/roadmaps selftest   # CI runs it in ops/scripts/ci-parallel-selftests.mjs
pnpm --filter @dodd/project-context selftest
pnpm --filter @dodd/mcp selftest
pnpm --filter @dodd/lessons selftest
pnpm --filter @dodd/activation selftest     # approved skill, check and app revisions (docs/activation.md)
pnpm --filter @dodd/ui selftest             # component library foundation: token parity, the D36 icon subset, Status, the action, status, label, number and chart components (packages/ui/README.md)
node ops/scripts/migrations.selftest.mjs
node packages/core-lib/src/inbound-contract.selftest.mjs   # Inbound row and decision identity, cache ownership, saved links, outward target recheck (synthetic)
node packages/core-lib/src/outward-action.selftest.mjs   # outward action: account and repository rechecked right before the write (fake gh, fake write)
node packages/core-lib/src/state-layout.selftest.mjs   # .dodd/ layout map, read-only inventory, synthetic fixture
(cd packages/tasks && node --import tsx ../../ops/scripts/state-backup.selftest.mjs)   # fresh clone, private backup and restore, a hard-killed restore rerun; CI runs it in ci-parallel-selftests.mjs
node ops/scripts/state-backup-safety.selftest.mjs   # strict options, existing state, SQLite side files, links, manifest paths
node ops/scripts/state-backup-hardening.selftest.mjs   # temp files, abandon-restore, partial backups, empty databases, nested copies
node ops/scripts/scratch.selftest.mjs   # scratch root: cleanup on exit, signal and error, keep, marker; the sweeper on a fake root (live owner, links, cap order); temp folder only
node ops/scripts/changelog.selftest.mjs
node ops/scripts/release-notes.selftest.mjs
node ops/scripts/move-workspace.selftest.mjs
node packages/core-lib/src/command-quote.selftest.mjs   # quoted command arguments through cmd.exe, PowerShell, Git Bash and sh (docs/agent-integration.md)
node ops/scripts/move-content.selftest.mjs
pnpm --filter @dodd/control-plane selftest   # every dashboard self-test, found by name (scripts/run-by-name.mjs)
node ops/scripts/jira-markdown.selftest.mjs
node ops/scripts/pipeline.selftest.mjs        # dev clones, the staging copy, pack releases, the updater
node ops/scripts/train.selftest.mjs           # merge train: create, status, land, drop and their refusals (bare-repo fixture, stub gh)
node ops/scripts/ci-select.selftest.mjs      # PR CI path map: unmapped selects everything, the ci.yml step gates agree with the map (temp repo)
node ops/scripts/codex-sync.selftest.mjs      # codex-sync: the config.toml editor, the AGENTS.md flattener, the hooks piece (fake codex, temp Codex home)
node ops/scripts/attach.selftest.mjs          # attach: the managed block, settings and env merges, skill links, detach, symlinked files (temp homes)
node ops/scripts/mcp-status.selftest.mjs      # status-only bridge probe, using synthetic credentials and local fixtures
node ops/scripts/service-supervisor.selftest.mjs # isolated supervisor: stand-in and real MCP/scheduler roles on loopback fixture ports, jobs paused
node ops/scripts/supervised-start.selftest.mjs # launcher: supervised start vs direct fallback, production plans; live node jobs: catch-up across a web restart, hard-killed scheduler reconciled as interrupted without a rerun
node ops/scripts/supervised-mcp-role.selftest.mjs # the shared MCP server as a supervised production role: ownership decision, MCP ready, web restart leaves it running, Ctrl-C and control stop end it, foreign listener refused; real daemon on loopback fixture ports
node ops/scripts/stop-running.selftest.mjs # Windows/POSIX public stop entry points: ownership refusal, direct and supervisor fallback, unrelated process preservation on ephemeral ports
node ops/scripts/launcher-ownership.selftest.mjs # copied actual launcher/updater entries: competing registrations, optional process identity, explicit workspace forwarding; disposable preparation and ephemeral ports
node ops/scripts/stock-launch-port.selftest.mjs # stock CLI/shims: selected-port start/open/update, two workspaces, ownership and preflight refusal, owned fixture Next and suppressed desktop/browser brokers
node ops/scripts/next-project.selftest.mjs # real Next setup/typegen/dev on two disposable selected ports; shared config/declaration preservation and route validation
node ops/scripts/start-dashboard.selftest.mjs # the launcher's two modes: a source tree installs and runs next dev; a release artifact skips the install, keeps ensure-native and runs next start; /api/health dist
node ops/scripts/scheduler-lease.selftest.mjs # concurrent acquire, stalled and dead owners, unreadable lease state; embedded and supervised schedulers on one lease (hard-kill handover), DODD_SCHEDULER=0, no node:sqlite; /api/health shape and leaks
node ops/scripts/agy-sync.selftest.mjs        # agy-sync: the Antigravity dodd plugin and AGENTS.md sync (temp Antigravity home)
node plugins/dodd/hooks/installed-claude.selftest.mjs # Claude directory marketplace cache, approvals and delegated Stop
node plugins/dodd/hooks/agy-hook.selftest.mjs # Antigravity hook adapter (SessionStart, PreInvocation, PreToolUse, Stop)
node plugins/dodd/hooks/codex-hook.selftest.mjs # Codex hook adapter's lessons modes (SessionStart, UserPromptSubmit, PreToolUse with apply_patch and MCP, Stop, verify; Codex's output schema)
```

CI (`.github/workflows/ci.yml`) runs typechecks, self-tests, a production Next.js
dashboard build and the leak scan. Its runners are Linux, so the widget self-test skips there; it runs on Windows
(a release replays the CI steps in the dev clone).

Doctor validates portable project manifests and the private machine registry
when present, using the metadata-only project-context validator.

### CI cost and the runner

Standard GitHub-hosted runners are free on a public repository. A private copy (a
fork kept private, or this repository before it is public) has a monthly allowance
(the Free plan includes about 2,000 minutes, and a macOS minute counts about 10
times); when it or the payment method runs out, GitHub refuses every job ("recent
account payments have failed"; jobs fail in seconds with no steps), which also
blocks `release.mjs`. Either way `.github/workflows/ci.yml` keeps runs short:

| What | Rule |
| --- | --- |
| macOS job | Off unless the repository variable `MACOS_CI` is `1`; then only the release PR (head `stage`, in this repo, into `main`), pushes to `main` and `workflow_dispatch`. Never feature PRs or pushes to `stage`. A manual run with the `macos` input runs it whatever the variable (docs/shipping.md, "macOS CI"). A skipped job leaves the `ci` workflow green, which is what `release.mjs --prepare` and `--finish` wait for. |
| Affected self-tests on PRs | The `changes` job runs `ops/scripts/ci-select.mjs`. On a PR it maps each changed path to self-test groups (`packages`, `hooks`, `scripts`, `dashboard`) with the globs of `.github/path-map.json` (data only; `ops/scripts/lib/path-map.mjs` loads it and `ops/scripts/lib/ci-paths.mjs` is the CI-group view); every heavy step but install, `ensure-native` and typecheck is gated on one group, and a job runs only when one of its steps can. A path no glob matches selects every group, and so does a self-protected path (the map, its loader, the selector, `ci.yml`, the review-tier and council scripts: `SELF_PROTECTED` in `lib/path-map.mjs`), whatever the map says, and so does a symlink, submodule or mode change at any path (read from `git diff --raw`; the repository itself tracks none, and `path-map.selftest.mjs` fails if one appears); `path-map.selftest.mjs` lints the map for dead, shadowed and unused entries. The map's `tiers` list holds the review tier's place rules (`docs/shipping.md`, "Review tier classifier"). A rule must name every group whose commands load a file it matches; `ci-select.selftest.mjs` follows each gated command's imports and fails otherwise. Paths built at run time and folders a self-test scans (`plugins/`, `migrations/`) are mapped by hand, each with a pinned check. A PR is classified with its base's copy of `ci-select.mjs` and the map, so it cannot narrow its own run (a base without them selects every group). A docs-only PR (`docs/`, `changelog/`, `CHANGELOG.md`, `README.md`) selects none and skips the self-test jobs. A failed diff fails `changes`. Pushes (`stage`, `main`, `train/**`) and manual runs select every group, so the full suite still runs before anything lands. The one exception is a merge-train landing on `stage` whose tree a passed full train run already tested: it selects none (the job reads that run with `actions: read`; docs/shipping.md, "Merge train"). `leak-scan` and `changelog` always run, and `pr-text.yml` is its own workflow. `node ops/scripts/ci-select.mjs --files <a>,<b>` shows what a change would select. |
| Affected tests on PRs | Inside the selected groups a PR runs only the tests nearest to its files: for each changed file about four minutes of browser specs (they run side by side) and a minute of self-tests, those with a like name and the fewest files in between first. The self-tests that read the source itself always run (`ALWAYS`). The merge queue runs all of them. `ci-select.mjs` builds a graph of the checkout (`ops/scripts/lib/affected.mjs`: imports, workspace packages, the scripts and folders a test names, the page behind an address a browser spec opens and the API routes that page calls) and `ops/scripts/lib/ci-tests.mjs` lists the files behind each self-test, browser spec and smoke step. The result is a list of names to leave out (`CI_SKIP`), never one to run: a test that is not in it, a new one too, runs. Every test runs when a changed code file is reached by no test, when nobody starts a changed self-test (no runner, step of `ci.yml` or other test; the log names it), for a file of the root, `.github/`, `patches/` and the selection itself, for a path the map does not know, and when the graph cannot be made. The `changes` job prints each chosen test with the file that chose it. Its base's copy decides here too. Only a PR is shorter: the merge queue, pushes and manual runs do everything, and that run finds what a graph cannot see (a path put together at run time). So a green PR is not a full run: in a replay of 353 failed runs with 236 real failures, 125 ran every test anyway, and of the 111 with a choice 34 left out at least one real failure and 12 (11%) would have been green on the PR. The merge queue catches all of them. A job with nothing left still runs and passes within seconds, since the council counts the jobs by name. |
| Superseded runs | A newer push to a PR, or to a train branch (`train/**`), cancels that PR's or train's running `ci` run (and `pr-text` its older run). Pushes to `main` and `stage` and manual runs have a group per commit and are never cancelled, so the run `--prepare` waits for stays alive. |
| Self-test jobs | All jobs use Node 26. Pushes, merge queue runs and manual runs also run `checks` on the Node 24 floor. `checks` (typecheck, package and hook self-tests), `checks-scripts` (the parallel suite and script self-tests), `checks-dashboard` (control-plane build, `ci-build.mjs`, one half of its self-tests and the smoke runs, with a cached Next build; a PR builds here only for a test that reads the build), `checks-dashboard-2` (the same build and the other half) and `checks-dashboard-scripts` (the launcher and release self-tests) run at the same time, each with its own install, on GitHub-hosted `ubuntu-latest`. Every `- run:` command sits in exactly one of them, in replay order (the build of `checks-dashboard-2` is a named step, so the replay builds once), and `ci-local.mjs` and `release.mjs` replay all of them whatever the gates. Most self-tests are not `- run:` lines of their own but entries in a parallel runner's list (next row): add a new self-test to the runner of the job with the least time in the CI log. A self-test of the dashboard is in no list: `pnpm --filter @dodd/control-plane selftest` finds it by name (row "Dashboard self-tests"). Give it its own `- run:` line only when `ci-select.selftest.mjs` pins its direct command. Each job installs pnpm into `runner.temp` and sets `TMPDIR` to it, so jobs that start together never share files. |
| Browser jobs | `dashboard-e2e-1` to `dashboard-e2e-6` run the dashboard [end-to-end suite](dashboard/tests.md#end-to-end-suite) (headless Chrome, a production build, in six parts side by side, each about 5 to 8 minutes with its own install and cached Next build). They run when the `dashboard` group is selected, so a docs-only PR skips them, on GitHub-hosted `ubuntu-latest` like the self-test jobs; if the image ever lacks Google Chrome it fetches Playwright's Chromium. Their steps (one definition, a YAML anchor) are named steps with a `run:` key, not `- run:` lines, so `release.mjs` and `ci-local.mjs` do not replay it. Each job runs the part its id ends in (`run.mjs --shard`); a PR uses only as many parts as its specs are worth, and the others end before the install (`e2e/part.mjs`), so "Re-run failed jobs" repeats only the part that failed. The job `dashboard-e2e` needs the six and is green only when all are `success`: it is the one name the council tools and the stage attestation read. `ci-summary` asks for all seven (`E2E_PARTS` in `ci-summary.mjs`), and the workflow lint refuses a split that leaves specs out. A failing part uploads its screenshots and server logs as the `e2e-output-<job>` artifact. |
| Short jobs | `leak-scan`, `changelog`, `changes` and `pr-text.yml` take seconds and run on `ubuntu-latest`, so they never queue behind a self-test job. Each hosted job bills at least one minute, about 4 per PR push. |
| Dashboard self-tests | `apps/control-plane/scripts/run-by-name.mjs` finds every `*.selftest.{ts,tsx,mjs}` in `scripts/` and `e2e/fixtures/`, so a new one is only a file. What it needs stands on its first line, as `// @selftest <word>, <word>`: `react-server` (run with `--conditions=react-server`), `slow` (start first), `own-step` (it has a `- run:` line of its own in `ci.yml`, so the runner leaves it out). Any other form fails the run. Pool, environment and time limit are those of the next row. `--shard 1/2` runs one of two halves, filled by the seconds the long tests took (`SECONDS` in the runner); the two jobs of CI run one each. `ci-select.selftest.mjs` compares the files Git knows with what the jobs run and fails on a dashboard self-test that no job runs or that runs twice. |
| Parallel self-tests | Five runners start self-tests concurrently in one bounded worker pool each (`ops/scripts/lib/parallel-runner.mjs`), longest first: `ci-parallel-packages.mjs` (the nine packages' `selftest` scripts, expanded from each `package.json`, plus the core-lib quota, outcome, text and command-quoting tests), `ci-parallel-hooks.mjs` and `ci-parallel-checks-scripts.mjs` in `checks`, `ci-parallel-selftests.mjs` (versions, pipeline, train and the other script self-tests) in `checks-scripts`, and `ci-parallel-dashboard-scripts.mjs` in `checks-dashboard-scripts`. A multi-part script is listed one `--part` per entry, so the pool bounds every process; `ci-parallel-selftests.selftest.mjs` fails when a runner's part list differs from the parts the script fans out to itself. The pool size is the CPU count, at least 4 and at most 6 (8 for the packages, dashboard and `ci-parallel-selftests.mjs` runners); `DODD_SELFTEST_CONCURRENCY` overrides it. They share the install and all must pass. Each suite has a time limit (15 minutes, `DODD_SELFTEST_TIMEOUT_MS`): one still running then has its process tree killed and fails as timed out, so a suite that never exits cannot hold the job until the GitHub job limit. A suite stopped at its limit first has its process tree (pid, parent, age, command) listed in the log. A suite known to end in seconds can carry its own shorter `timeoutMs` (`upgrade-txn.selftest.mjs --part 4`: 5 minutes); when `DODD_SELFTEST_TIMEOUT_MS` is set it decides instead, up or down. In `update-acceptance.mjs --artifacts` and `--faults`, a command that has not exited in 3 minutes (`DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS`) is stopped and fails its row by name. It exits 1 when a suite fails, 130 when stopped with Ctrl-C and 143 on SIGTERM. |

**The runner.** Every Linux job runs on GitHub-hosted `ubuntu-latest`. No workflow reads a runner
variable or names a self-hosted runner, and `release.selftest.mjs` fails if one does. Never
register a self-hosted runner to this repository or to a public fork of it: a pull request from
a fork would run on that machine. macOS stays hosted and follows the rules above.

The Dodd band (a mod of the `dodd` plugin) has its own tests, which need the `claude`
CLI and are not in CI: `claude plugin test plugins/dodd`, and `claude plugin validate
plugins/dodd`. Run both after changing `plugins/dodd/hooks/band.tsx`.

### Hostile-input harness

Run `node ops/scripts/hostile-harness.mjs` before opening a PR that touches `ops/scripts/`, `packages/core-lib/`
or any code that resolves, compares or prints a path or a configuration value. It is also in CI as
`hostile-harness.selftest.mjs`. Everything happens under one temporary folder: no network, no port, no
dashboard, and the real user profile is never read (`move-workspace` gets a fake `--home`). Options:
`--list` (the cases and what each guards), `--case <id>[,<id>]`, `--json`, `--keep` (keep the temp folder of a failing case).
Exit 0 when every case passes, 1 when one fails.

| Case | What it asserts |
| --- | --- |
| `entry-via-junction` | `state-inventory`, `dodd doctor --plan` and `doctor` reached through a junction or symlink to the core still run and print JSON (the `isMainModule` check compares real paths). |
| `roots-roundtrip` | A workspace under a folder with spaces, unicode, a decomposed accent, `$&`/`$1` sequences, quotes, a leading dash, `%VAR%`, `=` and `,`, or a path past 260 characters is found, named back exactly and read (`state-inventory`, `state-backup` plan, create and verify, `doctor`) with no stack trace. Names the OS refuses are skipped and reported. |
| `no-secret-echo` | With secret-shaped values in the environment, `.env`, `dodd.config.yaml` and a log, none of `doctor` (text and JSON), `dodd` (plan and unknown action), `state-inventory`, `state-backup`, `leak-scan --text` or `move-content` prints a value, in plain, JSON-escaped, percent-encoded or base64 form. The report names the variable, never the value. |
| `move-content-confined` | `move-content --apply` refuses a source or target that leaves `content/` lexically (`..`, a drive) or through a junction inside it, and never changes the folder a junction points to. |
| `move-content-literal-names` | A folder named with `$&`, `$1`, `$$`, spaces and unicode moves, its references are rewritten character for character, and `--rollback` restores the tree byte for byte. |
| `backup-links-not-followed` | `state-backup create` refuses a junction standing in for state, and with `--allow-links` never copies what it points to. |
| `setup-hostile-names` | `dodd setup` under an org folder with `$&`, `$1`, spaces and unicode creates the workspace, links `dodd-core`, records that exact path in `installs.json` and is idempotent; a workspace name with a trailing dot or space, a path that leaves the org, and an org folder inside the core are refused before anything is created. |
| `move-workspace-literal` | (Windows) `move-workspace` to a path with `$&` rewrites a stored transcript and a file in the moved folder to that exact path, and `--rollback` restores them. |

Each case lists the council findings of its class in `refs` (`hostile-harness.mjs`). The fixtures
(`lib/hostile-fixtures.mjs`) build secret shapes from fragments at run time, so the repository holds no token
shape. To cover a new command, add a case that runs it through `ctx.runChecked` (which applies the secret and
stack-trace checks) and asserts what must stay true of the files around it. A case never leaves the
temp folder; `hostile-harness.selftest.mjs` aims the detectors at planted leaks and checks every case.

### Entry-point smoke

Run `node ops/scripts/entry-smoke.mjs --base origin/stage` before opening a PR that changes code under `ops/`,
`packages/`, `services/` or `plugins/`. A unit test imports a module; a user runs the command, and a missing import, a
renamed export, a registry row without an action or a script that exits silently only shows up then (core #21 shipped a
full `doctor` that crashed on a missing import with both reviewers at 9/10). It is also in CI as `entry-smoke.selftest.mjs`.

- **Which entry points.** The files changed since `--base` (plus uncommitted and untracked files), `--files a,b`, or `--all`.
  A static import graph over `ops/`, `packages/`, `services/`, `plugins/` and the control-plane scripts maps each changed
  file to the entry points that import it, directly or through other modules; a changed workspace package selects whoever imports
  it. A change to `lib/action-registry.json` selects `dodd.mjs`; a change to the smoke itself selects all. A changed file no
  entry point reaches is listed ("no entry point reaches"): say in the PR which command reaches it and run that.
- **What runs.** `ops/scripts/lib/entry-smoke-specs.mjs` holds one spec per entry point: the real arguments, the exit codes it may
  end with and the output shape (JSON keys, a pattern). Each case gets a fresh workspace, home and temp folder under one temporary
  folder, with no network and no port. Every case also fails on a stack trace, a missing-module error, a secret value in the output
  or a silent exit 0. `dodd.mjs` gets one `--plan` case per promised action (a pinned list, so a deleted registry row is noticed);
  `doctor` runs both `--quick` and the full path; the MCP server is started and asked for `initialize` and `tools/list`;
  every hook is fed an event and must exit 0 without a crash.
- **Adding an entry point.** A new script under `ops/scripts`, a hook in the action registry or a file in `services/mcp/bin` needs a
  spec, or a row in `SKIPPED` that says why it is not smoked and what covers it; `entry-smoke.selftest.mjs` fails otherwise.
- Options: `--list`, `--entry <path>[,<path>]`, `--json`. Exit 0 when all selected entry points pass, 1 when one fails.

## Checking an install

```bash
cd <core>
node ops/scripts/doctor.mjs --ws <workspace>
```

It is read-only: it reports, with the fix for each problem, and changes nothing.
It probes the dashboard on 38472 (a staging copy: its own port); for an install
started on another port (`dodd start --port`), pass `--port <n>` or set
`DODD_DASHBOARD_PORT`, which `upgrade.mjs --port` does for you. The MCP server is
probed on `DODD_MCP_PORT`, else on that port plus 2, where `dodd start --port` runs it.
A `DODD_MCP_PORT` that is the dashboard's own port is a `FAIL` (two services on one
port), and a `git status` that fails is reported as "not known", never as a clean checkout.
It checks:
- the last complete content index rebuild duration, with a warning above 2,000 ms;
- the tools (Node 24+, git, pnpm, the claude CLI; git and pnpm are only `info` when
  missing for a release artifact, which runs without them);
- the core checkout: branch, uncommitted changes, local commits, how far behind
  `origin/main` it is, a newer release, the native SQLite module, and `WARN` for a
  stray `dodd-release.json` (a checkout with `.git` is never run as an artifact);
- or, for a release artifact (`dodd-release.json` at the core's root and no `.git`,
  [setup.md](setup.md), "A release artifact"), the same folder checked against that
  manifest instead of git, offline: `release artifact` (`info`: name, version,
  platform, tag and commit), `platform` (`FAIL` when it was built for another
  platform), `integrity` (`ok` when every file and link matches; `FAIL` naming the
  changed, missing and extra files, empty folders and links, with "reinstall this release"),
  and `native modules` (`info` when `ensure-native` replaced better-sqlite3's binary;
  setup and `dodd start` run it and record the new binary in the install receipt).
  That binary is the only file allowed to differ, and only when this Node's ABI is not
  the build's; the `integrity` row then says "N-1 of N files match" and names it. Any
  other changed native binary (sharp's, for example), or better-sqlite3's with the
  build's own ABI, is a changed file and fails. What the running dashboard writes into
  the folder (`.next/cache/`, `.next/trace`, the launcher's `..next.dodd-owners/` records beside `.next`, the `<binary>.shared-<pid>-<time>` copy
  `ensure-native` leaves beside the binary it replaced) is not counted as a change.
  A file in `.next/server/route-cache/` passes only as a copy of a prerendered file the
  release ships in `.next/server/app/`: the same bytes for a `.body`, the same status and
  headers for a `.meta`. Any other file there is reported as not in the release.
  Hashing every file takes a few seconds; the detail says how long;
- the workspace config: it parses, the job definitions are valid, the module roots
  exist;
- the packs: each contract pack's state (`ok` active; `info` off, with the reason; `WARN`
  held, with the reason), and `WARN` "pack '<id>' is not built: run its build step" when
  one of its commands names a file that is not there (a pack cloned from source has no
  `dist/` until its build step runs; `dodd <command>` then exits 2);
- the workspace files: recursive instruction references from present `CLAUDE.md`,
  `AGENTS.md` and `Codex.core.md` entry points, Claude's external-import approval,
  the plugin marketplaces, `.gitignore`. References resolve relative to their
  containing file (or `~/` from the user's home); diagnostics name the host,
  root, source line and missing/unreadable target or import cycle. Shared files
  are read once, optional absent host roots are ignored, and fenced/indented
  examples are not imports. Recognized leading `Read` bridges to instruction
  filenames are followed too; arbitrary prose and document links are not. An
  `AGENTS.md` generated by codex-sync is a leaf (its imports are inlined);
- the content layout: old layouts, missions (counted, and checked for a status),
  sessions without a log in any session folder, content folders the Library does
  not read,
  non-Markdown files in the inbox;
- Claude Code: the `dodd` MCP server, plugin enablement and the installed
  plugin cache in `CLAUDE_CONFIG_DIR` (default `~/.claude`), and the statusline
  writer setting alongside independently observed quota data.
  The `presence` row reports whether the plugin's hook ran in the last day. It is `ok` when the
  newest `<state>/presence/*.json` was seen under 24 h ago, `WARN` when every file
  is older or unreadable, or there is none while the `dodd` plugin is enabled,
  `info` when `DODD_PRESENCE=0` is set or the plugin is off. Never a failure, and
  it deletes nothing (the presence readers prune stale files);
- Codex (optional, never a failure): whether it is installed, the `dodd` MCP
  server in its `config.toml`, and the generated `AGENTS.md` (current, under
  Codex's size cap), from `codex-sync.mjs --check --json` ([codex.md](codex.md));
- Antigravity (optional): the home checked by `agy-sync`, the Dodd plugin and
  generated instructions. Pass `--agy-home <dir>` to check a specific isolated
  provider from another shell ([antigravity.md](antigravity.md)).
- the lessons, lesson approval (`lesson approval`: the changes waiting in
  Review, no baseline yet, or a damaged
  `.dodd/lessons/activations.json`; [lessons.md](lessons.md), "Approving lesson
  changes"), pending migrations, each pack's `requires.core`, and the running
  dashboard.

Results are `ok`, `info`, `WARN` (works, should be fixed), `FAIL` (broken) and
`skip` (could not be checked here). It exits 1 when anything failed.
- `--quick` skips the slow checks (job definitions, lessons, imports);
- `--fetch` fetches from the remote first, so "behind" is current;
- `--json` prints the rows for other tools.

`upgrade.mjs` runs it after every upgrade. Run it yourself after editing the
workspace by hand, or whenever the dashboard or the `dodd:*` skills look wrong.

## Updating

**Core and packs:**

```bash
dodd update                 # the newest release; restarts the dashboard
dodd update --from <folder> # the same, from release files downloaded by hand (offline)
dodd update --check         # the plan and what blocks it, as JSON; changes nothing
dodd stop                   # stop the dashboard (rollback needs it stopped)
dodd rollback               # what going back would move; changes nothing
dodd rollback --yes         # go back to what you had before the last update
```

`dodd update` is the same as Update now on System > Versions and updates. It runs the core's
`update.mjs`, which runs `upgrade.mjs` in phases ([shipping.md](shipping.md#the-update-transaction-v052)):
it installs the new releases beside the running ones while the dashboard keeps
running, stops the dashboard only for the switch and the migrations, and starts it
again. It prints where its log is when it begins, and its outcome when it ends: the
state (updated, up to date, rolled back, failed), what moved from which version to
which, the core folder now in use, the log, and how to roll back. The same outcome is
in `<workspace>/.dodd/updates/status.json`, which System > Versions and updates reads. On Windows
the restarted dashboard runs in a minimised window that closes when it stops, or without a
window when it ran in the background before (`dodd logs` shows its output then). Its
startup output goes to `<workspace>/.dodd/updates/<time>-restart-<n>.log`, one file per
attempt (`-restart-previous-<n>.log` for the start after a rollback), on every platform; the
outcome names the last one. The file keeps the dashboard's output for as long as it runs;
each update keeps the newest 10 of them. When the rollback after a failed start is refused (another
installer holds `versions/.install.lock`) or stops part-way, nothing is started and the
outcome names `upgrade.mjs --recover`; when it leaves only files a migration changed, the
previous release starts and the outcome names `--recover --keep-changes` too. A finalize
that fails is said, with the `--recover` that finishes it. Where
the core's release comes from depends on how it was installed:

- **An installed release** (`npx @dodd-zone/dodd@latest setup`): the newest GitHub
  Release that carries this platform's artifact, checked like at install (its tag on
  `main`, `SHA256SUMS`, the attestation when `gh` is installed;
  [shipping.md](shipping.md#release-artifacts-from-github)). Nothing is built. The
  core's update needs Node and the platform's tools to stop the dashboard
  (PowerShell on Windows), not pnpm or git.
- **A clone:** the newest release tag fetched from `origin`, then `pnpm install`.

**What blocks an update (Windows).** Before anything stops, the updater looks for programs
that run from the core or pack folders, and refuses while one does (`blockers` in `dodd update
--check`; "Close these first" on System > Versions and updates). The dashboard and what its launcher started,
a pack's own service included, do not count. The launcher is found by going up from the program
on the dashboard's port to the highest `node`, `pnpm` or `cmd` parent whose command line names
the core, a pack, the workspace or `start.bat`; what an agent or a terminal above it started
separately still blocks, unless its own command line names one of them. When all that blocks is
an agent's Stop-hook verify (`wt hook-stop`, `wt hook-verify`), the updater looks again for up to
about 20 seconds and says that it waited. On macOS and Linux the updater does not check this.

**Packs** update the git way in this release, with either kind of core: each pack
moves to its newest release tag whose range fits the core. **That needs git.**
Without git, `dodd update` does not see the packs and leaves them as they are, with
no warning. pnpm is needed only when a pack that changes has a `pnpm-lock.yaml` and npm
packages that it runs with (`dependencies` in its `package.json`);
when it is missing, the update fails while preparing, before anything is switched.

`dodd rollback` runs `versions.mjs rollback` for the workspace `dodd` resolved, and
needs no tools beyond Node. It puts back the previous committed selection: the core
and pack releases and the pack lock as they were before the last update. Without
`--yes` it only shows what it would move. Migrations stay applied unless you add
`--revert-migrations`. A `--ws` is refused (`invalid-rollback-arguments`): `dodd`
finds `<org>/dodd` on its own; for a workspace with another name, run it from the
workspace folder or set `DODD_HOME`. It refuses
while the dashboard runs, so stop the dashboard first (`dodd stop`, or Ctrl+C in the
window that runs it), and run `dodd start` afterwards. For a dashboard on another port, pass
`--port <number>` (or set `DODD_DASHBOARD_PORT`), so it checks that port. When the
switch fails part-way, it puts the links back as they were; if that fails too, it
says what is left to do (`upgrade.mjs --recover`, or the links to fix by hand). When
the old release folder was already removed, it is
extracted again from `versions/cache/`, offline, but only when the cached files still
hash to what the update recorded. Rollback needs the versions layout, which every
installed release has; a clone gets it once with
`node ops/scripts/versions.mjs adopt --ws <workspace>`.

**Another version, offline, or a clone moving to releases.** `dodd update` takes the
newest release from GitHub, or, with `--from <folder>`, the release files in that
folder (the same folder `upgrade.mjs --from` takes, below), offline. For another
version or a clone moving to releases, stop the dashboard and run `upgrade.mjs` from
the core yourself, then `dodd start`:

```bash
node <core>/ops/scripts/upgrade.mjs --check --ws <workspace>    # what an update would do; changes nothing but the fetch
node <core>/ops/scripts/upgrade.mjs --ws <workspace> --to 0.61.0
node <core>/ops/scripts/upgrade.mjs --ws <workspace> --from <folder or bundle>
node <core>/ops/scripts/upgrade.mjs --ws <workspace> --dist artifact
```

- `--to <version>` picks a release other than the newest.
- `--from <folder or bundle>` installs from files copied over: for an installed release, a
  folder with the platform's tarball, its `.dodd-release.json` and `SHA256SUMS` (or
  `<tarball>.sha256`, what `build-artifact.mjs --out` writes); for a clone, a bundle
  ([shipping.md](shipping.md#without-the-remote)).
- `--dist artifact` moves a clone in the versions layout to installed releases at
  its next release. The git folder stays as the previous release, so `dodd rollback`
  goes back to it. A clone that is not moved keeps updating from git as before.

With single checkouts (a clone without the versions layout), run `upgrade.mjs` from a
plain terminal with Claude and the dashboard closed. It refuses otherwise, because
they run code from the core. It fast-forwards to the release, installs, runs the
workspace migrations, runs `doctor.mjs` and prints what to do by hand.

In the versions layout, only the dashboard has to be stopped: each release is
installed in its own folder, open Claude sessions keep the release they started
with, and new sessions get the new one ([shipping.md](shipping.md), "Updating without
closing sessions").

**Workspace only:** `node ops/scripts/migrate.mjs --ws <workspace>` shows which
workspace migrations this core has that the workspace lacks; `--apply` applies
them ([shipping.md](shipping.md), "Workspace migrations").

Then restart the dashboard: `dodd start --restart` stops the running one, does the install
steps and starts it again. Without `--restart` a start only says that Dodd already runs.
Add `--background` to need no window.

**Pack (a single checkout, added by hand as in [setup.md](setup.md#4-optional-a-pack)):** `git pull` in the pack, then
`pnpm install` if it has a `package.json`. Restart the dashboard.

**MCP server:** nothing to do. Claude Code starts a fresh server for each session,
from the current code. In the versions layout a session that was already open keeps
its server on the release it started with; restart Claude to move it.

**Pack (versions layout):** `upgrade.mjs` installs the pack's new release beside the
old one, like the core's; no `git pull` in the pack.

**After a Node.js upgrade:** run `node ops/scripts/ensure-native.mjs`. The
native SQLite binary is built for one Node version. The script tries to load it
and fetches the right one when loading fails. pnpm hard-links that binary into
every checkout from its store, so the script first moves this checkout's link
aside and downloads a new file; other checkouts and a running dashboard keep
their copy.

## Backups

Back up the workspace folder. Within it:

**Must keep:**
- `content/`
- `dodd.config.yaml`
- `content.yaml`
- `.env`
- `CLAUDE.md`
- `.claude/settings.json`

**Private state** (`.dodd/`) is not in Git: the workspace `.gitignore` keeps it
out. A fresh clone of the workspace has the tracked content (tasks, missions,
sessions, lessons, reports) and none of the pending items, receipts, before-images
or run history. Back the state folder up with `state-backup.mjs`, which classifies
each file by the layout map ([architecture.md](architecture.md), "Machine state"):

```bash
node ops/scripts/state-backup.mjs status  --ws <workspace>   # present, absent or restore incomplete (read-only)
node ops/scripts/state-backup.mjs plan    --ws <workspace>   # what a backup carries and skips (read-only)
node ops/scripts/state-backup.mjs create  <backup-folder> --ws <workspace>
node ops/scripts/state-backup.mjs verify  <backup-folder>
node ops/scripts/state-backup.mjs restore <backup-folder> --ws <workspace>
node ops/scripts/state-backup.mjs abandon-restore --ws <workspace>   # give up an interrupted restore whose backup is lost
```

- **Strict options.** `create` and `restore` write, so they need an explicit
  `--ws`; they never fall back to `DODD_HOME`. `status` and `plan` fall back to
  `DODD_HOME`, then the current folder. An unknown option (there is no
  `--dry-run`: use `plan`), `--ws=<folder>`, an empty or extra argument is a usage
  error (exit 2) before anything is read or written. `create` and `restore` also
  need `--ws` to name a workspace (a folder with `dodd.config.yaml`), so a
  mistyped path creates nothing.
- **Stop writers first.** Stop the dashboard, the supervisor and scheduled jobs
  before a backup or a restore. Other files are copied one at a time, and the
  command warns when it sees that Dodd runs for the workspace, and goes on all
  the same: it can't see every writer, so stopping first stays the advice.
- **What a backup carries:** every file whose layout rule is `required` or
  `optional` (`--required-only` drops the optional logs and before-images), every
  `packs/<id>/` folder, and every path the map does not know, listed as unknown so
  it is preserved for review. A new file inside a private folder such as
  `knowledge-updates/` or `lessons/` is carried by its folder's rule. It skips
  `never` paths (caches, presence, the lesson index) and every lock file: any name
  ending `.lock` or `.lock.json`, wherever it is. A lock belongs to a process on
  this machine, and a restored one would block its store on the other machine. It
  also skips the temp files an interrupted atomic write leaves
  (`<file>.<pid>.<id>.tmp`). `plan` and `create` summarise carried unknown paths
  by top-level folder, with file counts and sizes.
- **Nested workspace copies.** A folder anywhere in the state folder that holds
  its own `.dodd/` or `.jarvis/` or a `dodd.config.yaml` (an old full copy kept
  by an upgrade, a preview workspace, a copy inside `backups/` or `migrations/`)
  is a nested copy; a copy inside another counts once. It is never skipped
  silently: `create` stops until you choose `--include-nested-copies` (carry it)
  or `--exclude-nested-copies` (leave it out; the manifest's `skipped` list and
  the command's output name each folder with its counts).
- **Databases.** A file named `*.db`, `*.sqlite` or `*.sqlite3` with a SQLite
  header is copied through SQLite's online backup, and its `-wal`, `-shm` and
  `-journal` files are skipped wherever it lives: the copy already holds their
  content. When the core's SQLite driver cannot load, a database is copied as a
  file, and `create` fails if a `-wal` or `-journal` beside it holds data, rather
  than lose those rows. A database-named file that is not SQLite is copied as a
  file and listed.
- **Links.** Links and junctions are never followed. When one stands where a
  restore location should be (for example `decisions/` as a junction), `create`
  fails, because the backup would silently lack that state; replace it with a real
  folder, or pass `--allow-links` to back up without it. `create` and restore
  also refuse when the state folder itself is a link or junction.
- **The backup** is a new folder outside the workspace (`create` refuses a
  folder inside it, where content auto-commit could commit it, and an existing
  folder): `manifest.json`, with each file's size and SHA-256, and `state/`. It is
  written under a temporary name, checked with `verify`, and renamed only when
  it verifies. On macOS and Linux it
  is owner-only. On Windows it inherits the permissions of the folder it is
  created in, so put it in your user profile: a folder at the root of another
  drive is often readable by other users. Store it like `.env`: it holds receipts,
  before-images and the tunnel credential `remote/tunnel-token`.
- **The manifest is not signed.** `verify` proves only that the backup matches its
  own manifest: anyone who can write the backup folder can change what a restore
  writes under `.dodd/`. Paths must be portable (no reserved device names such as
  `CON`, `CONIN$` or `aux.json`, no name over 255 bytes, no trailing dot or
  space, no two names that differ only in case, not the restore marker); a backup
  with any other path is invalid, and `create` refuses such names up front.
  Opening a database inside the backup leaves its `-wal` and `-shm` beside it:
  `verify` notes and ignores them, and restore copies only the database file.
- **Restore** checks the whole backup first. It writes nothing when a file is
  missing, changed or extra, when the target already holds private state, when a
  file there differs from the backup, when a database's side files are there
  without it, or when a path runs through a link or junction. It never overwrites.
  A SQLite database with no rows in any table is what a dashboard creates on its
  first start, so it does not count as state: `status` lists it as an empty
  database, and restore replaces it (and its side files) with the backup's copy.
  To count rows, `status`, restore and Doctor read a copy of the database in
  the system temp folder, removed right after, never the file in `.dodd/`. Every other file counts, including
  zero-byte ones such as reserved task ids. `--merge` adds only the backup's missing files to existing state; files deleted
  since the backup come back (for example a session you un-dismissed is dismissed
  again). Restore writes each file atomically, skips files that already match, and
  keeps `.dodd/restore-incomplete.json` until every file verifies. After an
  interruption, `status` and Doctor report "restore incomplete": rerun the same
  restore to finish it; the rerun also removes the temp files a kill between
  writing and renaming left. Those temp files carry the backup's id, so a rerun or
  `abandon-restore` never removes another writer's (a marker whose id is not a
  backup id removes the marker only). `abandon-restore` refuses a state folder that
  is itself a link or junction, like restore and `create`. If that backup is lost,
  `abandon-restore` removes the marker and those temp files and keeps the files
  already restored: check them, or empty the state folder and restore another
  backup. Before writing, restore checks that no database it would replace is open
  in another process (Windows only: on macOS and Linux an open file cannot be
  seen) and stops with the file to free; a write error stops it the same way, and
  a rerun continues. The check moves the empty database aside and back; if it
  cannot be put back (a process recreated it), the aside copy, which holds no rows,
  is removed and the restore stops with that message. `create` refuses while that marker exists: a backup of a
  half-restored folder would verify but lack the locations not yet restored (rerun
  the restore, or give it up with `abandon-restore`).
- **Interrupted backups.** `create` records each temporary folder it starts in
  `.dodd/state-backup.json`, and the folder holds a `partial.json` it wrote
  itself. A backup killed part-way leaves `<backup-folder>.partial-*`, which holds
  private state: `status` reports it, and the next `create` (to any folder)
  removes it once its process has ended. The record holds the process id and its
  start time, so a reused process id does not make an ended create look alive. A
  folder that was not recorded, lacks its own matching `partial.json`, belongs to a
  create still running, or holds a link is never removed. If the start time cannot
  be read, a live process id counts as unconfirmed: the folder is kept and
  `status` still reports it.
- **Doctor** reports this as "private state" under Workspace. `absent` means a
  fresh clone (restore the backup) or a new install (nothing to restore).
- **What Git carries of the answers:** an answer to a decision a task asked is
  appended to the task, so a clone has it. Answers to decisions a job or session
  asked, project knowledge update receipts and lesson queue decisions are only in
  private state, so they come back only from the backup.

The core and packs are Git repositories. Back them up by pushing, or with a
bundle:

```bash
git -C <core> bundle create <somewhere>/dodd-core.bundle --all
```

The table in [architecture.md](architecture.md) lists every file under `.dodd/`
and whether it is safe to delete.

## Moving folders

Claude Code, the Claude desktop app and Codex remember sessions by the folder
they ran in, and a workspace's config, launchers and run history name folders
too. Renaming a workspace, the core or a pack by hand loses those links.
`ops/scripts/move-workspace.mjs` moves the folders and rewrites every record that
names them:
- the Claude Code session folder, transcripts' `cwd`, `~/.claude.json`, settings,
  plugin records and prompt history;
- the desktop app's Code sessions, worktree list and shadow-git links, wherever
  the app keeps them: `%LOCALAPPDATA%\Claude-Data\<package>` (the Store build) or
  `%APPDATA%\Claude` (the regular installer);
- Codex's sessions (the working folder on every line, keeping each line's byte
  length, because Codex's thread history indexes the files by offset), thread
  index, thread history and trusted projects;
- in the moved folders: `CLAUDE.md`, launchers, `.claude/*.json`, the workspace
  config, `content.yaml`, and every `package.json` and `pnpm-lock.yaml`. Their
  relative paths (`%~dp0..\dodd-core`, `@../dodd-core/CLAUDE.core.md`,
  `link:../../dodd-core/...`) are worked out again from where each file is now,
  so a workspace that moves one level deeper still finds the core, and a folder
  outside the move (`..\..\other-tool`) too. Only paths to something that
  exists change; other text with `../` in it stays as written;
- run history and desktop shortcuts.

```bash
node <core>/ops/scripts/move-workspace.mjs --move "<old>=<new>" [--move ...] [--junction "<old>"] [--apply [--install]]
```

1. **Dry run:** without `--apply` it prints what would change.
2. **Apply:** close Claude Code, the desktop app, Codex and the dashboard, then run
   it again from a plain terminal outside the moved folders, with `--apply`.
   - It backs up every file it edits and prints the `--rollback` command. The
     backup goes beside the moved folders, never inside one: `--backup <dir>`
     picks another place, and a folder inside a moved one is refused.
   - Before the first rename it checks that every folder can be renamed. A folder
     a program holds open (an Explorer window, an editor, a terminal whose current
     folder is inside it) stops it before anything changes, and the message names
     the folder. If a rename still fails halfway, it puts back the folders it
     already moved.
   - Moving a folder and its parent together works: list each one.
   - Moves may chain: a folder may move into the path another one leaves (the
     core moves first, then the workspace into its old path). Two folders
     swapping places is refused. Missing parents of a new path are made, and a
     rollback removes them.
   - Git's linked worktrees of a moved repository (the desktop app makes them in
     `.claude\worktrees\`) are repaired with `git worktree repair`, so both the
     repository and each worktree find each other again.
   - `--install` then runs `pnpm install` in every moved checkout, the core first
     with `ensure-native`. pnpm's links in `node_modules` hold absolute paths, so
     a moved checkout needs it before the dashboard starts.
   - `--junction` leaves a link at an old path for anything it missed. Start Claude
     Code and Codex from the new path, because starting them from the old one
     files new sessions under the old name. A path that another folder moves into can't
     have a link: `--junction` for it is refused before anything moves.
   - `--rollback` removes the link and never the folder behind it. If a real folder has
     taken the link's place, it says so and changes nothing. If the link was never made
     because a folder was already there, the rollback restores the files and stops with an
     error at that folder, which it leaves alone. Move that folder away, or close what holds
     a folder open, and run `--rollback` again: it goes on where it stopped.
3. **Reopen:** open the desktop app's Code tab on the new folder with its folder
   picker, not from the recent list.

`--rollback` refuses while Dodd or one of these apps runs. A file that changed since the move is kept beside it,
as `<name>.changed-since-move-<time>`, and named before anything is replaced. When something the move renamed is
gone since, nothing changes and its place is named: put it there again, or make an empty one there.

**Into the org layout** ([setup.md](setup.md)): an install with the workspace
beside an org folder that holds the core (and a pack) moves in one run. For
`Lab\dodd` (workspace) and `Lab\dodd_org\dodd` (core), with `Lab\dodd_org\dodd-acme`
(pack) if there is one:

```bash
node Lab\dodd_org\dodd\ops\scripts\move-workspace.mjs --move "Lab\dodd_org\dodd=Lab\dodd_org\dodd-core" --move "Lab\dodd_org\dodd-acme=Lab\dodd_org\packages\dodd-acme" --move "Lab\dodd=Lab\dodd_org\dodd"
```

Use full paths, leave out the pack's `--move` when there is none, and make the
empty `packages\` folder by hand then. After the dry run, run it again with
`--apply --install`, then `doctor.mjs --ws <new workspace>` and `start.bat`
from the new workspace folder.

**Folders moved with an older core** (before 0.4.1): run the same `--move` list
again with `--already-moved` (dry run, then `--apply`, apps closed). It finishes
what that version missed, and gives back the bytes it removed from Codex session
files, so Codex's thread history lines up again. A second pass reports zeros.

## Moving content

`move-workspace.mjs` moves whole checkouts and workspaces on disk. Moving folders
*inside* `content/` is a different job, done with `ops/scripts/move-content.mjs`:
a session to the mission it belongs to, two missions merged into one.

```bash
node <core>/ops/scripts/move-content.mjs --ws <workspace> --move "<from>=<to>" [--move ...] [--project <old>=<new>] [--apply]
```

- Paths are relative to `content/`: for example
  `--move "missions/a/sessions/2026-02-01-y=missions/b/sessions/2026-02-01-y"`.
- **Dry run:** without `--apply` it prints the moves and every file it would
  rewrite.
- **Apply:** `--apply` refuses while the dashboard runs (its jobs write the
  queues). It backs up every file it changes to `<state>/content-moves/<time>/`,
  with a manifest, then rewrites:
  - links, including the change in depth;
  - content paths written in other files (not in `brain/` or `ops-runs/`, nor in
    any folder whose bytes something else vouches for: one holding
    `.operating-brain/` or a checksum file such as `SHA256SUMS`,
    `ops/scripts/lib/managed.mjs`);
  - the lesson and proposal queues;
  - task `source:`s and next-step keys (and a task's `project:` with `--project`);
  - a session's `mission:` when it moves to another mission.
- **Undo:** `node <core>/ops/scripts/move-content.mjs --rollback <state>/content-moves/<time>/manifest.json`.

Folder names stay the same, so wiki-links and session ids keep working. Never
move a content folder by hand: the references would break.

## Old workspace layouts

`doctor.mjs` reports layouts from older cores as `old layout`, and content folders
the Library does not read as `not in the Library`.

- **Retired content folders** (the old `meta`, `labs` and `intel` areas and the
  vault's investigations): the core no longer reads them. Work on Dodd itself is a
  mission like any other. Move what you keep into a mission with
  `move-content.mjs`, which rewrites the references.
- **Status folders** (`content/missions/active/`, `draft/`, `on-hold/`,
  `complete/`): missions are flat now, with the status in the README's
  frontmatter.
- **A top-level sessions folder** (`sessions/`, `content/sessions/`): sessions live
  under their mission.
- **Content or code at the workspace root** (`missions/`, `vault/`, `apps/`,
  `packages/`, `node_modules/` and the like, `.claude/agents/`): content belongs
  in `content/`, code in the core checkout, and agents in the plugins.
  `.claude/skills/` is not an old layout: it holds the workspace skills that
  activation approves in Review ([activation.md](activation.md)).
- **Old job state** (`scheduled_runs/`, `ops/schedules/`, `ops/cache/`): job
  definitions now live in modules and machine state in `.dodd/`
  ([architecture.md](architecture.md)).

## Cleaning up

Run logs are never deleted automatically. To trim them:

```bash
find <workspace>/.dodd/jobs/logs -name "*.log" -mtime +60 -delete
```

On Windows PowerShell:

```powershell
Get-ChildItem <workspace>\.dodd\jobs\logs -Recurse -Filter *.log | Where-Object LastWriteTime -lt (Get-Date).AddDays(-60) | Remove-Item
```

`scheduler.log` rotates itself at 2 MB. Run history in `run-state.db` is small and
is kept.

### Scratch folders

Throwaway work (a release rehearsal, a review checkout, a headless browser profile, a
disposable install) goes under one root, `<os temp>/dodd-scratch/` (`%TEMP%\dodd-scratch`
on Windows, `$TMPDIR/dodd-scratch` or `/tmp/dodd-scratch` elsewhere, made absolute when
`TMPDIR`/`TEMP` is relative; inside WSL it is the Linux `/tmp`, a different folder from the
Windows one). Never directly in the temp folder, and never a folder without an owner marker:
the sweeper treats a folder it cannot attribute as possibly live.

- **From a script:** `createScratch(label)` in `ops/scripts/lib/scratch.mjs` makes
  `<root>/<run-id>-<label>` with an owner marker (`.dodd-scratch-owner.json`: pid, parent pid,
  `T3CODE_THREAD_ID` when set, platform, created, `keep_until`) and removes the folder when the
  process ends: normal exit, `process.exit`, an uncaught error, and SIGINT, SIGTERM, SIGHUP and
  (on Windows) SIGBREAK. If the program handles a signal itself, the folder stays until it exits.
  `{ keep: true }` or `handle.keep()` leaves it; `keepUntil` also protects it from the sweeper
  until then. Removal retries a file another process holds, clears read-only files, handles
  Windows long paths, never follows a symlink or junction and refuses a folder that turns into
  a link while it is being removed.
- **From a shell or an agent:** `DIR=$(node ops/scripts/scratch.mjs new <label> [--keep-until 12h])`
  makes the marked folder and prints its path; `node ops/scripts/scratch.mjs rm "$DIR"` removes it
  (only an absolute path of a folder directly under the root; an empty or relative argument, a link
  a folder whose owner process is still running and one whose `keep_until` is in the future are refused unless the owner is the shell running the command or, for `keep_until`, the folder was made under the same `T3CODE_THREAD_ID`; `--force` overrides both).
  The marker names the shell that ran the command as the owner (`--owner-pid` overrides it), but
  that shell is often gone a second later (one per tool call), so the folder is also kept until
  `--keep-until`, 24 hours from now by default.
- **The root must be ours:** a `dodd-scratch` that is a link, or belongs to another user on a
  shared `/tmp`, is refused by the helper, the CLI and the sweeper.
- **What a hard kill leaves behind** (SIGKILL, power loss, "End task") is removed by
  `ops/scripts/scratch-sweep.mjs`. It prints a dry run by default; `--apply` removes. A folder
  with a valid marker goes when its owner pid is gone and it is older than `--max-age-hours` (24)
  or its `keep_until` has passed; then, oldest first, the folders whose owner is gone go until the
  root fits `--cap-gib` (20), and it stops the moment it fits (the size is measured again before
  each removal). The cap never takes a folder younger than `--cap-min-age-hours` (default
  `--max-age-hours`), so at the defaults it adds nothing to the age rule. A running owner and a `keep_until`
  in the future are never removed, even over the cap. A marker written on another platform (a
  Windows pid seen from WSL) cannot be checked, so that folder waits 7 days. **A folder with no
  valid marker** (missing, a non-numeric pid, a bad time) has an unknown owner: it may be
  a live run's. It counts toward the cap but is never removed for it, and goes only when nothing
  inside it has changed for 7 days (changed: the newest mtime, ctime or birthtime of anything inside,
  so a copy that keeps old modification times counts as new). Links and files directly in the root are left alone.
  The sweep skips `System Volume Information`, `$RECYCLE.BIN` and `_devdrive-check` at the root
  regardless of case. A permission denial anywhere in the tree, including the owner marker,
  keeps the folder. Other I/O failures stop the sweep. The output lists skipped names and a count. These skipped
  folders do not count toward the cap. The
  `scratch-sweep` job in the `updates` module runs it daily at 04:40 UTC and ships **off**: enable
  it with `jobs.scratch-sweep.enabled: true` in `dodd.config.yaml` after a dry run lists what you
  expect.
- **`update-acceptance.mjs`** puts its disposable install here by default, copies `report.md`,
  `report.json` and `logs/` to an evidence folder (`--evidence <dir>`, default
  `<os temp>/dodd-evidence/<folder name>`) and deletes the install at the end unless `--keep-install`
  (then it stays 7 days). If the copy fails, the install is kept (7 days) and the run exits nonzero.
  An explicit `--out` is the caller's, is never deleted, and may not be inside the scratch root (refused when the path as given or where it really leads is under it, so a junction or symlink into it, or one inside a folder of it, counts).

## Troubleshooting

### "Could not locate the bindings file" (better-sqlite3)

better-sqlite3's native binary is missing. This is usual when an `.npmrc` sets
`ignore-scripts=true`, after a Node upgrade, or in a fresh clone.

Fix: run `node ops/scripts/ensure-native.mjs` in the core. `pnpm rebuild` does
not help while install scripts are ignored.

If the script fails, it needs network access to download the prebuilt binary,
and a Node version that better-sqlite3 publishes binaries for.

Symptoms:
- System > Jobs shows no jobs;
- the scheduler log says it failed to start;
- `jobs list` fails.

### The dashboard will not start: port 38472 in use

Something else holds the port, and the message says what it can tell: the Dodd dashboard of
another workspace, another program, or something that did not answer in time. (When it is this
workspace's own dashboard, `dodd start` says that it already runs; `dodd start --restart`
restarts it.)

- Stop a dashboard with `dodd stop` (`--port <n>` for another port), or Ctrl C in its window.
- `dodd status` lists what runs for this workspace; `dodd logs` shows what a background start printed ([setup.md](setup.md#in-the-background)).
- Or find the process: `netstat -ano | findstr 38472` on Windows,
  `lsof -i :38472` elsewhere.
- Or run a second server on another port ([setup.md](setup.md)).

### Jobs do not run

Check, in order:

1. **Is the scheduler on?** System > Jobs shows a banner when the dashboard was started
   with `DODD_SCHEDULER=0`, when it failed to start (see `.dodd/jobs/scheduler.log`),
   when its Node has no built-in `node:sqlite` for the scheduler lease, or when it is on
   standby because another process owns the lease ([jobs.md](jobs.md), "One scheduler
   per workspace"). `GET /api/health` and doctor's `scheduler` row show the same state.
2. **Is the job switched on?** Check System > Jobs, or `jobs.<name>.enabled`. A broken
   `dodd.config.yaml` turns every Claude job off.
3. **Is it scheduled here?** Its definition needs `managedBy: jobs`. Jobs that say
   "Runs elsewhere" are not fired by this scheduler.
4. **Are jobs paused?** System > Jobs shows a banner.
5. **Was the dashboard running at the fire time?** A missed fire runs once at the
   next start, or at the 15-minute sweep if it never ran at all.
6. **Is the job new?** The dashboard must be restarted to discover it.
7. **Is it an off week** of a biweekly job?

`DODD_HOME=<workspace> pnpm --filter @dodd/jobs jobs plan` shows what a start
would do for each job, and why.

### A job fails or is degraded

- Open the job on System > Jobs to see the last run and the log tail. The full log is
  `.dodd/jobs/logs/<job>/<runId>.log`.
- **Degraded**: Claude asked for a tool that `allowedTools` or the capability map
  does not allow. Add the capability (manifest, job config, `dodd.config.yaml`
  map) or change the prompt.
- **Fails before Claude starts**: an unresolved `{{...}}`, a missing required
  module config value, or an unmapped capability. The log says which.
- **Node job TLS errors behind a corporate proxy** (`SELF_SIGNED_CERT_IN_CHAIN`):
  add `--use-system-ca` to the job's `exec.args`, so Node uses the OS trust
  store.
- **A job is stuck as running**: if the dashboard process died, the next start
  marks the run failed. If the dashboard is up and the run is past its
  `timeoutMin`, check the log. The lock is released when the run's process ends.

### System > Jobs says that dodd.config.yaml can't be used

The alert gives the parse or validation error. Usual causes:

- a tab character;
- an unknown top-level key (`job:` for `jobs:`);
- the retired `org:` key.

Fix the file. Claude jobs return to their switches at once. Restart the dashboard
if pack modules were missing.

### Inbound is empty or stale

- **GitHub**: run `gh auth status`. The first load on a new machine waits for
  four searches, up to 15 seconds each; later loads are served from cache and
  refreshed in the background. A failed search is named above the list, with its reason and Retry.
- **Jira, Slack, Calendar**: their installed packs write the Inbound caches.
  - Check that it is on and its keys are in `<workspace>/.env`.
  - Check its last run on System > Jobs, and `.dodd/cache/inbound/<source>.status.json`.

### The MCP server does not connect

Run `claude mcp list`. The server prints its refusal reason to stderr. Common ones:

- `DODD_HOME` is unset;
- it points at a folder without `content/`;
- it points at the core checkout.

Re-register it with the right `-e DODD_HOME=` ([setup.md](setup.md)).

### The Sessions page is empty or slow

- It reads `~/.claude/projects/`, or `CLAUDE_CONFIG_DIR`, and `~/.codex/sessions/`,
  or `CODEX_HOME`. Check that the dashboard's environment has the same values as your
  Claude Code and Codex.
- The list begins with the sessions that you started. Those of agents and jobs are under
  **Started by**: Agents, or All.
- The search builds its index when somebody first looks. Until it is whole, a line says how
  many of the sessions were searched, "Searched 120 of 200 sessions".

### Pages are slow

Start the dashboard with `DODD_PERF=1`. Each data load logs
`[perf] <label> <ms>` in the dashboard window.

- The first load after a start is slower: Next.js compiles the page in dev mode,
  and caches are empty.
- Content lists are cached while nothing changes, and GitHub results are served
  stale-while-revalidate ([architecture.md](architecture.md)).

### A task or note edit says it changed elsewhere

Another writer saved first: the MCP server, an editor, or another tab. The
dashboard loads the current version. Make your change again.

## Committing workspace content

Sessions, the dashboard, the MCP server and jobs all write into the workspace;
none of them commits. `ops/scripts/commit-content.mjs` is the one committer, and
everything that commits workspace content goes through it:

- **Sessions:** `dodd:session-summary` ends with
  `node <core>/ops/scripts/commit-content.mjs --paths <session folder> <other files> [--task T-NNNN]`.
- **Scheduled files.** The optional workspace automation pack's `content-commit` job (every
  30 minutes, off by default) runs it with `--machine` and selects all files
  under `content/` and `profiles/`. Git ignore rules apply to untracked files.
  Tracked files remain eligible even if an ignore rule now matches them. Check
  the installed pack's publication settings before enabling the job.
  A `--machine` run leaves two kinds of file for a later run: new scratch (an untracked
  file in a `_parts/` or `_tools/` folder, or an untracked `*.tmp` file, under `content/`;
  a tracked file there commits as usual) and files modified in the last
  10 minutes, so a draft still being written is not committed half done. Change the
  wait with `--quiet-minutes N` or `COMMIT_CONTENT_QUIET_MINUTES` (`0` turns it off;
  scratch always waits). A modified time more than a minute in the future is not recent. Deletions and files named with `--paths` are never held back.
  The run prints how many files it left; `--dry-run` lists them.

```bash
node ops/scripts/commit-content.mjs --paths content/missions/<m>/sessions/<s> --task T-0042
node ops/scripts/commit-content.mjs --machine --push --dry-run
```

Use `--message <subject>`, `--task T-NNNN`, and `--session <id>` to set commit
metadata. The session defaults to `CLAUDE_CODE_SESSION_ID` outside a job. The
default run commits locally, and `--no-push` explicitly selects that behavior.
Use `--push` to request publication and `--dry-run` to preview the selected mode.
`--push` and `--no-push` are mutually exclusive.

What it guarantees:

- **Workspace:** `DODD_HOME`, which must be the top of a git checkout on `main`;
  anything else is refused (exit 2).
- **Explicit paths only:** never `git add -A`. Only the listed paths that git
  reports as modified, deleted or untracked are staged, and the commit is limited
  to them, so a file another session staged stays staged and out of the commit.
  Preview and commit refuse symlinks and junctions anywhere on or below a
  selected path, including ignored folders. Select a narrower path or move
  the link out of the tree. The clean-worktree check before a rebase covers
  the entire checkout. The command checks paths before and after Git status,
  before staging and before committing. It copies selected files into a
  temporary tree, stages them in a private index, scans those blobs and
  commits that index. Later edits stay in the working tree. These checks
  cannot prevent all concurrent filesystem changes during a Git command.
  Keep other writers from replacing directories during the run.
  The commit is built on the HEAD seen at the start and moves `main` only if
  it is still there; a commit another writer made meanwhile is never reverted
  (exit 3, nothing committed). If Windows refuses the final index update, the
  commit and its ledger row stay, the run resets the index entries of those
  files and exits 3.
  Commit hooks (`pre-commit`, `prepare-commit-msg`, `commit-msg`, `post-commit`)
  still run, but on the scanned tree: index entries a `pre-commit` hook adds
  are not committed, and commit signing does not apply. Git 2.36 or newer runs
  them through `git hook run`; older Git on Linux and macOS runs the hook
  files directly, and older Git on Windows is refused up front (exit 2). If the
  selected files already match HEAD when the commit is built, the run exits 3
  with "nothing to commit" and writes no commit or ledger row.
  Already-staged changes inside selected paths are refused (exit 2), preserving
  partial staging; unrelated staged paths stay staged. With no selected changes,
  a run with `--push` still checks or retries pending publication.
- **One run at a time:** an exclusive lock file,
  `.dodd/locks/commit-content.lock` (pid and time inside). A second run waits for
  it (up to 5 minutes, then exit 4). A local live holder is never displaced just
  because its lock is old. A dead local holder, or a foreign/unreadable lock older
  than 10 minutes, can be reclaimed. A git `index.lock` is waited out for up to 30 seconds.
- **Secret scan** of the staged blobs, with the secret rules of the leak scanner
  (`lib/leak-rules.mjs`: GitHub, Slack, AWS and JWT tokens, private keys). On a
  finding nothing is committed, the run's staging is undone, and only the file and
  rule names are printed (exit 1). Emails, Slack ids, user paths and the org
  denylist are not checked: a private workspace is full of them.
- **Trailers:** `Task: T-NNNN` and `Session: <id>` when known (a job run gets no
  `Session:`, even from a dashboard started inside a Claude session), and always
  `Committed-by: commit-content`, so `git log --grep "Committed-by: commit-content"`
  lists every automated commit.
- **Push.** Fetch the existing remote `main` into a private ref. Check that
  every unpublished commit has one parent, changes files within the selected
  paths, agrees with any existing ledger record, and passes the secret scan.
  With `--push`, machine selection can record eligible commits made outside
  the script before pushing. An invocation using `--paths` requires existing
  records. Push the exact SHA checked. Git calls time out after 60 seconds.
  The run reports a publication notice if the remote is unavailable, Git
  declines the push, or outgoing history needs reconciliation. The local
  snapshot stays in Git and the run exits successfully. Secret-scan failures,
  invalid ledgers, and Git failures during commit or rebase still exit nonzero.
- **Preview.** `--dry-run` lists prospective local changes offline. Add
  `--push` to query the remote main and report every outgoing
  SHA, path count, ledger or adoption status, and blocking reason. The same commit
  checks protect a real publication. The preview may download missing Git objects
  and leaves refs, the index, the worktree and the ledger intact. A blocked or
  unavailable preview exits nonzero. The eventual publisher rechecks history and
  scans new commits when they exist.
- **Rebase:** a divergent remote is rebased once only when the index and worktree
  are clean and the script originally created all outgoing commits. It skips
  automatic rebase when there is a commit adopted from outside the script.
  Rebase runs without autostash or updating other branches. Dirty/staged work is
  left intact and the publication notice asks you to reconcile them before retrying.
  Rebase conflicts are aborted and pending commits remain local. No force push.
- **Ledger:** `.dodd/commit-content.jsonl` records a pending event (`pushed: false`)
  durably before any push and a completion event (`pushed: true`) afterward, with
  `time`, `sha`, `paths`, `task`, and `session`. Read the latest event for each SHA;
  rebase events add `rebasedFrom` to relate rewritten SHAs. Older one-event records
  remain valid. An unreadable ledger refuses changes/publication instead of
  forgetting pending work. A failed push remains retryable on the next clean-tree
  `--push` run, and a push accepted before its completion event is recovered
  idempotently. Use the same path selection when retrying a recorded commit.

Its self-test, `node ops/scripts/commit-content.selftest.mjs`, runs in CI.

## Leak scan

Run it before you commit to the core or share it:

```bash
node ops/scripts/leak-scan.mjs --require-denylist
```

It checks tracked files for emails, tokens, personal paths and denylisted org
terms. Before a push, `--push` reads the commits and the branch name instead
([shipping.md](shipping.md), "The scan before a push"). Matches of denylisted terms are masked unless `LEAK_SCAN_SHOW=1`. A real
value in the core moves to module config, `identity`, `.env` or a pack.

The denylist is private and lives in the owner's layout (a pack's `leak-denylist.txt`, or
`LEAK_SCAN_DENYLIST` / `LEAK_SCAN_DENYLIST_FILE`). **`ci-local.mjs` runs this scan too**: with a
denylist it fails on a finding, and on a clone without one it **skips the scan with a warning**
("no org denylist found") so the other 49 checks still tell you whether CI will pass. It
still fails when `LEAK_SCAN_DENYLIST_FILE` or `LEAK_SCAN_DENYLIST` is set but gives no terms (an
unreadable file, say), and with `--require-denylist`, which is what to pass when the scan must
not be skipped. `--no-leak-scan` leaves it out. CI itself always requires the denylist.
