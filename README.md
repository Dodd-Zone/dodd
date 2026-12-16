<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img src="docs/assets/banner-light.svg" width="100%" alt="Dōdd: many agents, one plan. Plan, review and carry work across coding agent sessions in one local workspace. Install with npx @dodd-zone/dodd@latest setup.">
</picture>

<p>
  <a href="https://dodd.zone"><b>Website</b></a> ·
  <a href="#quick-start"><b>Install</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a> ·
  <a href="https://github.com/Dodd-Zone/dodd/releases"><b>Releases</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

<a href="https://github.com/Dodd-Zone/dodd/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/Dodd-Zone/dodd/ci.yml?branch=main&style=flat-square&label=ci"></a>
<a href="https://github.com/Dodd-Zone/dodd/actions/workflows/release-artifacts.yml"><img alt="Release build status" src="https://img.shields.io/github/actions/workflow/status/Dodd-Zone/dodd/release-artifacts.yml?event=release&style=flat-square&label=release%20build"></a>
<a href="https://github.com/Dodd-Zone/dodd/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Dodd-Zone/dodd?style=flat-square&label=release"></a>
<a href="https://www.npmjs.com/package/@dodd-zone/dodd"><img alt="Installer on npm" src="https://img.shields.io/npm/v/@dodd-zone/dodd?style=flat-square&label=npm%20%40dodd-zone%2Fdodd"></a>
<a href="docs/setup.md#1-prerequisites"><img alt="Node 24 or newer" src="https://img.shields.io/badge/node-%3E%3D24-5f6b69?style=flat-square"></a>
<a href="docs/shipping.md#verify-a-release-by-hand"><img alt="Release builds for win32-x64, linux-x64 and darwin-arm64" src="https://img.shields.io/badge/builds-win32--x64%20%C2%B7%20linux--x64%20%C2%B7%20darwin--arm64-5f6b69?style=flat-square"></a>
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/Dodd-Zone/dodd?style=flat-square"></a>

<br><br>

<img src="docs/assets/screens/today.jpg" width="100%" alt="The Dōdd dashboard's Today page with sample data: questions from agent sessions waiting for an answer, with yes, no and option buttons, and the open agenda below.">

<sub>Today, with sample data: questions waiting for you and the open agenda.</sub>

</div>

Dōdd is an open-source, local workspace for one person's AI-assisted work. Tasks, missions, notes
and session logs live in a Markdown folder you own; a dashboard, a scheduler, an MCP server and a
Claude Code plugin let you and your coding agents plan, review and hand work over in one place.
This repository is the **core**: code only. Your content, config and machine state stay in a
separate **workspace** folder, and **packs** add optional features.

**Contents:** [What you get](#what-you-get) · [Quick start](#quick-start) · [How it works](#how-it-works) ·
[Update and roll back](#update-and-roll-back) · [Documentation](#documentation) ·
[Platform support](#platform-and-harness-support) · [Packs](#packs) · [Contributing](#contributing-and-security)

## What you get

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/route.svg" width="40" alt=""><br>
<b>Plans that outlast a session</b><br>
<sub>Missions, roadmaps and tasks in a Markdown workspace that every session can read.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/agents.svg" width="40" alt=""><br>
<b>One workspace for your agents</b><br>
<sub>The Claude Code plugin and the MCP server connect sessions; <code>dodd sync</code> sets up Claude Code, Codex and Antigravity.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/doc.svg" width="40" alt=""><br>
<b>Summaries and handoffs</b><br>
<sub>A session log records what changed, what was checked and where the next session starts.</sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/question.svg" width="40" alt=""><br>
<b>Questions that wait for you</b><br>
<sub>Agents ask; you answer on Today, and copy a command to resume a session in its own tool.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/eye.svg" width="40" alt=""><br>
<b>One review queue</b><br>
<sub>Project knowledge updates and lesson candidates wait in Review until you approve them.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/bulb.svg" width="40" alt=""><br>
<b>Lessons that come back</b><br>
<sub>Approved lessons are surfaced by the plugin's hooks when a later session matches them.</sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/clock.svg" width="40" alt=""><br>
<b>Scheduled jobs</b><br>
<sub>The scheduler runs Node scripts and <code>claude -p</code> jobs. Every Claude job ships switched off.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/layers.svg" width="40" alt=""><br>
<b>Optional packs</b><br>
<sub>GitHub, Worktrees, Agent integration, Workspace Automation and the Windows Health Widget.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/lock.svg" width="40" alt=""><br>
<b>Local by default</b><br>
<sub>The dashboard listens on loopback, <code>127.0.0.1:38472</code>, and your content stays in your folder.</sub>
</td>
</tr>
</table>

<table>
<tr>
<td width="40%" valign="top"><img src="docs/assets/screens/questions.jpg" width="100%" alt="Today on a phone with sample data: three questions from sessions, one with yes and no buttons and two with options to choose from."></td>
<td width="60%" valign="top">
<img src="docs/assets/screens/review.jpg" width="100%" alt="The Review queue with sample data: two knowledge updates pending for the ORBIT and ATLAS projects and a new lesson waiting for approval.">
<br><br>
<img src="docs/assets/screens/resume.jpg" width="100%" alt="A Claude Code session in the Sessions inspector with sample data and its Copy resume command button.">
</td>
</tr>
<tr>
<td><sub>Answer questions from your phone.</sub></td>
<td><sub>Approve knowledge and lesson changes in Review, and resume any session in its own tool.</sub></td>
</tr>
</table>

## Quick start

> [!IMPORTANT]
> You need **Node.js 24 or newer** on Windows x64, Linux x64 or macOS on Apple silicon.
> macOS has never been run or tested, so it is marked unverified.

```bash
npx @dodd-zone/dodd@latest setup
```

`setup` downloads the core release for your platform and verifies it. It installs the core in an
org folder (`~/dodd`, or the folder you pass with `--org`). Then it:

- creates your workspace, `<org>/dodd`, with every path already filled in;
- offers the catalog packs;
- offers to connect Claude Code, Codex and Antigravity, showing each change before making it;
- starts the dashboard at <http://localhost:38472>.

`--yes` takes the default answers. Running `setup` again adds what is missing and never
overwrites your files. [docs/setup.md](docs/setup.md) has the details.

After that, day to day:

```bash
dodd start            # start the dashboard, or restart it
dodd open             # open it in the browser, starting it first if needed
dodd update           # update the core and packs to the newest release
dodd rollback --yes   # go back to what you had before the last update
```

> [!TIP]
> `npx` does not put `dodd` on your PATH: run `npm install -g @dodd-zone/dodd` once, or type
> `npx @dodd-zone/dodd@latest <command>`. The workspace's `start` and `open` launchers do the same
> as `dodd start` and `dodd open`.

> [!NOTE]
> Whether a job runs is decided by `dodd.config.yaml` (`jobs.<name>.enabled`) or the switch on
> System > Jobs. Every Claude job the core ships is off by default, because they spend tokens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/install-dark.png">
  <img src="docs/assets/install-light.png" width="100%" alt="Install flow: npx @dodd-zone/dodd@latest setup downloads the GitHub Release for this platform, verifies the tag on main, SHA256SUMS and the attestation, installs the core in versions/, creates the workspace and opens the dashboard on localhost:38472.">
</picture>

<details>
<summary><b>Install from source</b> (contributors)</summary>

<br>

Make an org folder, clone into it as `dodd-core`, then run `setup` from the clone and name the org:

```bash
mkdir dodd && cd dodd
git clone https://github.com/Dodd-Zone/dodd.git dodd-core
cd dodd-core
node ops/scripts/dodd.mjs setup --org ..
```

A source install also needs Git and pnpm 9.15.0. The
[setup prerequisites](docs/setup.md#1-prerequisites) explain how to install them. The workspace's
`start.bat` (or `start.sh`) installs the dependencies and runs the dashboard in development mode.
If the clone lives somewhere else, `setup --org <folder>` offers to link it into that org folder as
`dodd-core`.

</details>

<details>
<summary><b>Install offline</b> with <code>--from</code></summary>

<br>

Download the release files first (the platform's tarball, its `.dodd-release.json` and
`SHA256SUMS`) and pass their folder:

```bash
npx @dodd-zone/dodd@latest setup --from <folder>
```

The install receipt then records the on-`main` check as `not-checked-offline` and the attestation as
`not-checked`. See [Install](docs/setup.md#install).

</details>

<details>
<summary><b>Verify a release by hand</b></summary>

<br>

The install and the update check every release they take. To check one yourself, download the
platform's files and `SHA256SUMS`, check the sums, then the attestation (with the
[GitHub CLI](https://cli.github.com), signed in). Put the release's version in place of `X.Y.Z`, for
example `0.61.0` from the [latest release](https://github.com/Dodd-Zone/dodd/releases/latest):

```bash
gh release download vX.Y.Z --repo Dodd-Zone/dodd \
  --pattern 'dodd-core-X.Y.Z-win32-x64.*' --pattern SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify dodd-core-X.Y.Z-win32-x64.tar.gz --repo Dodd-Zone/dodd \
  --signer-workflow Dodd-Zone/dodd/.github/workflows/release-artifacts.yml \
  --source-ref refs/tags/vX.Y.Z --deny-self-hosted-runners
```

`sha256sum` comes with Git for Windows' Bash; on a Mac, use
`shasum -a 256 --check --ignore-missing SHA256SUMS`.
[Verify a release by hand](docs/shipping.md#verify-a-release-by-hand) explains what each flag pins.

</details>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-dark.png">
  <img src="docs/assets/workflow-light.png" width="100%" alt="The Dōdd workflow: plan, link work, build and test, then code and process reviews in parallel, update work, owner review, and summarize or hand off. Review findings loop back to building; saved context carries into the next session.">
</picture>

The core has four parts:

- a Markdown content tier: missions, sessions, vault, intel, labs, projects, the inbox (brain dump)
  and tasks;
- a scheduler for recurring jobs, which runs Node scripts and `claude -p` runs;
- a Next.js dashboard to read and drive all of it;
- a Claude Code plugin and an MCP server, so agent sessions can use it too.

<details>
<summary><b>What is in this repository</b></summary>

<br>

```
dodd/                   this repo (code)
  apps/control-plane/   dashboard (Next.js, 127.0.0.1:38472) with the scheduler inside
  services/jobs/        scheduler engine: discovery, catch-up, runners, templating, CLI
  services/mcp/         Dōdd MCP server: tasks and the brain dump for agent sessions
  packages/             core-lib, job-config, run-state, claude-runner, tasks, lessons
  modules/              core modules: dodd-improve, updates
  plugins/dodd/         Claude Code plugin: dodd:* skills and the dodd:admin agent
  templates/workspace/  starting point for a new workspace
  docs/                 documentation
my-workspace/           your workspace (content/, dodd.config.yaml, .env, .dodd/)
my-pack/                optional org pack (modules/, plugin/, CLAUDE.fragment.md)
```

`CLAUDE.core.md` holds the core conventions. A workspace's `CLAUDE.md` imports it, and any pack's
`CLAUDE.fragment.md`, with `@` lines. `CLAUDE.md` in this repo holds the rules for changing the core
itself. The skills and the admin agent ship as the `dodd` plugin from this repo's marketplace
(`.claude-plugin/marketplace.json`). A workspace enables it in its `.claude/settings.json`.

</details>

## Update and roll back

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/update-dark.png">
  <img src="docs/assets/update-light.png" width="100%" alt="dodd update fetches and verifies the newest release, installs it beside the running one, stops the dashboard only to switch and migrate, then starts it again. dodd rollback --yes, with the dashboard stopped, switches back to the previous core, packs and lock; then dodd start.">
</picture>

```bash
dodd update                 # the newest release; restarts the dashboard
dodd update --check         # the plan and what blocks it, as JSON; changes nothing
dodd rollback               # what going back would move; changes nothing
dodd rollback --yes         # go back to what you had before the last update
```

> [!WARNING]
> `dodd rollback` refuses while the dashboard runs. Stop it first (<kbd>Ctrl</kbd>+<kbd>C</kbd> in
> the window that runs it), then run `dodd start` afterwards. Migrations stay applied unless you
> add `--revert-migrations`.

> [!NOTE]
> Packs update the git way in this release: **that needs git**. Without git, `dodd update` does not
> see the packs and leaves them as they are. [Updating](docs/maintenance.md#updating) has the details.

## Documentation

Start with [docs/README.md](docs/README.md).

| | |
| --- | --- |
| [Setup](docs/setup.md) | New machine, new workspace, MCP and plugin registration, updating, moving |
| [Architecture](docs/architecture.md) | Processes, data on disk, caches, safety rails |
| [Configuration](docs/configuration.md) | `dodd.config.yaml`, `content.yaml`, `views.yaml`, environment variables, `.env` |
| [Dashboard](docs/dashboard.md) | Pages, shortcuts, Needs you rules, HTTP API |
| [Tasks and MCP](docs/tasks-and-mcp.md) | Tasks, brain dump, decisions, activity, the MCP server, the plugin |
| [Jobs](docs/jobs.md) | Job definitions, runners, the scheduler, CLI |
| [Modules and packs](docs/modules-and-packs.md) | Module manifests, dashboard declarations, packs |
| [Maintenance](docs/maintenance.md) | Checks, updates, backups, troubleshooting |

<details>
<summary><b>Troubleshooting</b></summary>

<br>

- **Check an install:** `dodd doctor` reports what it finds and changes nothing.
- **Port 38472 in use, jobs that do not run, an MCP server that does not connect:** see
  [Troubleshooting](docs/maintenance.md#troubleshooting).
- **A broken update:** `dodd rollback` shows what going back would move; add `--yes` to do it.

</details>

## Platform and harness support

macOS has never been run or tested, so it is marked unverified everywhere. The full table, with
what each mark rests on, is in [docs/setup.md](docs/setup.md#platform-and-harness-support).

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Used daily | Used daily |
| Linux, WSL | Self-tested | Self-tested | Self-tested |
| macOS | Unverified | Unverified | Unverified |

## Packs

Packs are optional. `setup` offers them. To add one later, stop the dashboard and run
`dodd packs install <id> --yes` (without `--yes` it only previews).

| Pack | What it adds | |
| --- | --- | --- |
| [GitHub](https://github.com/Dodd-Zone/dodd-pack-github) | Review requests, your pull requests and assigned issues in Inbound and Today | `github` |
| [Worktrees](https://github.com/Dodd-Zone/dodd-pack-worktree-monitoring) | `dodd wt` and a register of every worktree | `worktree-monitoring` |
| [Agent integration](https://github.com/Dodd-Zone/dodd-pack-agent-integration) | `dodd sync` for Claude Code, Codex and Antigravity, and Dōdd's Git checks | `agent-integration` |
| [Workspace Automation](https://github.com/Dodd-Zone/dodd-pack-workspace-automation) | Scheduled commits of the workspace's content | `workspace-automation` |
| [Health Widget](https://github.com/Dodd-Zone/dodd-pack-widget) | An always-on-top Windows bar of what needs you | `widget` |

<details>
<summary><b>Checks</b> (for contributors)</summary>

<br>

- `pnpm -r typecheck`
- Self-tests:
  - `pnpm --filter @dodd/run-state selftest`
  - `pnpm --filter @dodd/claude-runner selftest`
  - `pnpm --filter @dodd/jobs selftest`
  - `pnpm --filter @dodd/tasks selftest`
  - `pnpm --filter @dodd/mcp selftest`
  - `pnpm --filter @dodd/lessons selftest`
- `node ops/scripts/leak-scan.mjs`: fails on emails, tokens, personal paths and (with a denylist)
  org terms in tracked files.

CI runs all of the above. The images in this README are built from
[docs/assets/src](docs/assets/src/README.md).

</details>

## Contributing and security

Contributions are welcome. Read the [contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md)
first: pull requests go to `stage`, small and with one purpose. Report security problems
privately, as described in the [security policy](https://github.com/Dodd-Zone/.github/blob/main/SECURITY.md),
not in a public issue. Everyone taking part follows the
[code of conduct](https://github.com/Dodd-Zone/.github/blob/main/CODE_OF_CONDUCT.md).
Questions and bugs go to [issues](https://github.com/Dodd-Zone/dodd/issues).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Dodd contributors.

<div align="center">
<br>
<sub><a href="https://dodd.zone">dodd.zone</a> · Works with Claude Code, Codex and Antigravity · MIT licensed</sub>
</div>
