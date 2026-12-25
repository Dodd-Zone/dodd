<div align="center">

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone-dark.svg">
  <img src="docs/assets/banner-dark.svg" width="100%" alt="Dōdd. Many projects. One starting point.">
</picture>

<p>
  <a href="https://dodd.zone/"><b>Website</b></a> ·
  <a href="#quick-start"><b>Setup</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a> ·
  <a href="https://github.com/Dodd-Zone/dodd/releases"><b>Releases</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

</div>

Start each coding session in one local workspace. A connected agent can look up the project,
read its rules and linked tasks, and resume from a saved handoff.

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/workspace-compact-dark.svg">
  <img src="docs/assets/workspace-dark.svg" width="100%" alt="Claude Code, Codex, Antigravity and an agent running in T3 Code can read project context and work records using local MCP or workspace access. They can record progress and handoffs, and suggest lessons for your review.">
</picture>

This repository is the MIT-licensed core. Project notes, tasks and session logs live in a separate
workspace on your machine. The dashboard shows what needs your attention, and optional packs add
integrations and tools.

**Contents:** [Quick start](#quick-start) · [What you get](#what-you-get) · [How it works](#how-it-works) ·
[Update and roll back](#update-and-roll-back) · [Documentation](#documentation) ·
[Platform support](#platform-and-harness-support) · [Packs](#packs) · [Remove Dodd](#remove-dodd) · [Contributing](#contributing-and-security)

## Quick start

> [!IMPORTANT]
> You need **Node.js 24 or newer** on Windows x64, Linux x64 or macOS on Apple silicon.
> macOS has never been run or tested, so it is marked unverified.

```bash
npx @dodd-zone/dodd@latest setup
```

In Windows PowerShell, type `npx.cmd` in place of `npx` when it says "running scripts is disabled".

`setup` downloads the core release for your platform and verifies it. It installs the core in an
org folder (`~/dodd`, or the folder you pass with `--org`). Then it:

- creates your workspace, `<org>/dodd`, with every path already filled in;
- offers the catalog packs;
- offers to connect Claude Code, Codex and Antigravity, showing each change before making it;
- starts the dashboard at <http://localhost:38472>.

`--yes` takes the default answers. Running `setup` again adds what is missing and never
overwrites your files. [docs/setup.md](docs/setup.md) has the details.

Dodd does not start by itself after a restart of the PC or a sign-out. Until you run
`npx @dodd-zone/dodd@latest start --background`, no job runs and your agents have no Dodd tools.

> [!IMPORTANT]
> At its first start in your workspace, Claude Code asks "Allow external CLAUDE.md imports?" and
> preselects **No**. Choose **Yes**: your workspace's `CLAUDE.md` imports Dodd's own rules from the
> core folder beside it, and without them Claude does not know how to work with the workspace.

> [!TIP]
> `npx` does not put `dodd` on your PATH: run `npm install -g @dodd-zone/dodd` once, or type
> `npx @dodd-zone/dodd@latest <command>`. The workspace's `start` and `open` launchers do the same
> as `dodd start` and `dodd open`.

> [!NOTE]
> Whether a job runs is decided by `dodd.config.yaml` (`jobs.<name>.enabled`) or the switch on
> System > Jobs. Every Claude job the core ships is off by default, because they spend tokens.

<img src="docs/assets/install-dark.png" width="100%" alt="Install flow: npx @dodd-zone/dodd@latest setup downloads the GitHub Release for this platform, verifies the tag on main, SHA256SUMS and the attestation, installs the core in versions/, creates the workspace and opens the dashboard on localhost:38472.">

<details>
<summary><b>Install from source</b> (contributors)</summary>

<br>

Make an org folder, clone into it as `dodd-core`, then run `setup` from the clone and name the org:

```bash
mkdir dodd
cd dodd
git clone https://github.com/Dodd-Zone/dodd.git dodd-core
cd dodd-core
node ops/scripts/dodd.mjs setup --org ..
```

A source install also needs Git and pnpm 10.33.2. The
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
[GitHub CLI](https://cli.github.com), signed in). Put the release's version in place of `X.Y.Z`, from
the [latest release](https://github.com/Dodd-Zone/dodd/releases/latest):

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

## What you get

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/route.svg" width="40" alt=""><br>
<b>Find the right project</b><br>
<sub>Look up repository context and project rules by key, linked task or known path.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/agents.svg" width="40" alt=""><br>
<b>Connect your agents</b><br>
<sub>Use the local MCP server. <code>dodd sync claude-code</code>, <code>codex</code> or <code>antigravity</code> configures that program.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/doc.svg" width="40" alt=""><br>
<b>Save a handoff</b><br>
<sub>Record what changed, what was checked and where the next session can start.</sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/question.svg" width="40" alt=""><br>
<b>Track the work</b><br>
<sub>Link sessions and tasks to a plan, update roadmap steps and review decisions that need you.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/eye.svg" width="40" alt=""><br>
<b>Review proposed changes</b><br>
<sub>Review suggested lessons and project knowledge updates before they are applied.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/bulb.svg" width="40" alt=""><br>
<b>Reuse approved lessons</b><br>
<sub>Configured hooks can surface approved lessons when a later session matches.</sub>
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

## How it works

1. [Set up project context](docs/project-context.md) for a repository you already work in.
2. Link work through [missions, roadmaps and tasks](docs/dashboard.md#pages), and record progress as sessions and reviews move it forward.
3. Save a [summary or handoff](docs/tasks-and-mcp.md#writing-a-session-log-from-anywhere-session_log_write) so another session can pick it up. Review [lessons](docs/lessons.md) and proposed [project knowledge changes](docs/project-context.md) as they come up.

<img src="docs/assets/workflow-dark.png" width="100%" alt="The Dōdd workflow: plan, link work, build and test, then code and process reviews in parallel, update work, owner review, and summarize or hand off. Review findings loop back to building; saved context carries into the next session.">

<img src="docs/assets/screens/today.jpg" width="100%" alt="The Today dashboard shows questions awaiting an answer and the open agenda.">

The core has four parts:

- a Markdown content tier: missions, sessions, vault, projects, the inbox (brain dump)
  and tasks;
- a scheduler for recurring jobs, which runs Node scripts and `claude -p` runs;
- a Next.js dashboard to read and drive all of it;
- a Claude Code plugin and an MCP server, so agent sessions can use it too.

<details>
<summary><b>What is in this repository</b></summary>

<br>

```
dodd/                   this repo (code)
  apps/control-plane/   dashboard (Next.js, 127.0.0.1:38472)
  services/jobs/        scheduler engine: discovery, catch-up, runners, templating, CLI
  services/mcp/         Dōdd MCP server: the tools agent sessions use
  packages/             the libraries behind them (docs/architecture.md lists each)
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

<img src="docs/assets/update-dark.png" width="100%" alt="dodd update fetches and verifies the newest release, installs it beside the running one, stops the dashboard only to switch and migrate, then starts it again. dodd rollback --yes, with the dashboard stopped, switches back to the previous core, packs and lock; then dodd start.">

```bash
dodd update                 # the newest release; restarts the dashboard
dodd update --check         # the plan and what blocks it, as JSON; changes nothing
dodd rollback               # what going back would move; changes nothing
dodd rollback --yes         # go back to what you had before the last update
```

> [!WARNING]
> `dodd rollback` refuses while the dashboard runs. Stop it first (`dodd stop`), then run `dodd start` afterwards. Migrations stay applied unless you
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

Setup offers compatible packs when Git is available. To add one later in a versions-layout install,
stop the dashboard and run `dodd packs install <id> --yes`. Run it without `--yes` to preview.
It needs Git. It adds the pack to `moduleRoots` in `dodd.config.yaml` itself; if it cannot read that
file, it prints the lines for you to add. Then follow the pack’s instructions.

| Pack | What it adds | |
| --- | --- | --- |
| [GitHub](https://github.com/Dodd-Zone/dodd-pack-github) | Review requests, your pull requests and assigned issues in Inbound; what asks for your review also waits in Review | `github` |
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

## Remove Dodd

There is no uninstall command. Do these steps in this order: the first two need the folders that
step 4 deletes.

1. Stop the dashboard: `dodd stop`.
2. Disconnect each program you connected.
   - **Claude Code:** `dodd sync claude-code --undo` removes the status line and the MCP server.
     Run it again until it reports nothing to undo. If you attached Claude Code to the workspace,
     also run `dodd sync claude-code --detach`. Both commands show the change and ask first.
     If `/plugin` still lists the `dodd` plugin or marketplace, remove it there.
   - **Codex:** there is no undo command. If you attached Codex, run
     `dodd sync codex --only attach --detach`. It changes the files at once; add `--dry-run` to see
     the change before. Then, in your Codex folder (`~/.codex`, or
     `CODEX_HOME`), delete the `[mcp_servers.dodd]` table from `config.toml`, and every entry
     in `hooks.json` whose command names `codex-hook.mjs`. If you used `--raise-cap`, also
     remove `project_doc_max_bytes` from `config.toml`.
   - **Antigravity:** delete the folder `config/plugins/dodd` in `~/.gemini` (or `AGY_HOME`).
3. If you added a pack, read its README: it may have set up more, such as
   [Git checks](docs/agent-integration.md).
4. Copy what you want to keep out of your workspace (`content/` holds your tasks and notes).
   Then, in the org folder (`~/dodd`, or your `--org` folder), delete `dodd` (or your workspace's
   name), `dodd-core`, `versions` and `packages`. If `packages` holds pack clones of your own, keep
   them. Delete the org folder itself only if nothing else is in it. Then delete `~/.dodd`; all Dodd
   installs of your user share it, so keep it while another one stays.
5. If you installed the command, run `npm uninstall -g @dodd-zone/dodd`.

Node.js, Git, your project repositories and your agents' own session history stay.

## Contributing and security

Contributions are welcome. Read the [contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md)
first: pull requests go to `stage`, small and with one purpose. Report security problems
privately, as described in the [security policy](https://github.com/Dodd-Zone/.github/blob/main/SECURITY.md),
not in a public issue. Everyone taking part follows the
[code of conduct](https://github.com/Dodd-Zone/.github/blob/main/CODE_OF_CONDUCT.md).
Questions and bugs go to [issues](https://github.com/Dodd-Zone/dodd/issues).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Dodd contributors.
The fonts and libraries a download contains keep their own licences: [docs/licences.md](docs/licences.md).

<div align="center">
<br>
<sub><a href="https://dodd.zone">dodd.zone</a> · Works with Claude Code, Codex and Antigravity · MIT licensed</sub>
</div>
