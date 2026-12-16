# Dodd

A local operations platform for one person's AI-assisted work. It has four parts:

- a markdown content tier: missions, sessions, vault, intel, labs, projects, the
  inbox (brain dump) and tasks;
- a scheduler for recurring jobs, which runs node scripts and `claude -p` runs;
- a Next.js dashboard to read and drive all of it;
- a Claude Code plugin and an MCP server, so Claude sessions can use it too.

This repository is the **core**: code only. Your content, config, secrets and
machine state live in a separate **workspace** folder. Org-specific jobs and
skills come from **packs** you add to it.

```
dodd/            this repo (code)
  apps/control-plane/   dashboard (Next.js, 127.0.0.1:38472) with the scheduler inside
  services/jobs/        scheduler engine: discovery, catch-up, runners, templating, CLI
  services/mcp/         Dodd MCP server: tasks and the brain dump for Claude sessions
  packages/             core-lib, job-config, run-state, claude-runner, tasks, lessons
  modules/              core modules: dodd-improve, updates
  plugins/dodd/       Claude Code plugin: dodd:* skills and the dodd:admin agent
  templates/workspace/  starting point for a new workspace
  docs/                 documentation
my-workspace/      your workspace (content/, dodd.config.yaml, .env, .dodd/)
my-pack/           optional org pack (modules/, plugin/, CLAUDE.fragment.md)
```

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

## Quick start

You need Node 24 or newer. Then run:

```bash
npx @dodd-zone/dodd@latest setup
```

`setup` downloads the core release for your platform and verifies it. It installs
the core in an org folder (`~/dodd`, or the folder you pass with `--org`). Then it:

- creates your workspace, `<org>/dodd`, with every path already filled in;
- offers the catalog packs;
- offers to connect Claude Code, Codex and Antigravity, showing each change before
  making it;
- starts the dashboard at <http://localhost:38472>.

`--yes` takes the default answers. Running `setup` again adds what is missing and
never overwrites your files. [docs/setup.md](docs/setup.md) has the details.

After that, day to day:

```bash
dodd start            # start the dashboard, or restart it
dodd open             # open it in the browser, starting it first if needed
dodd update           # update the core and packs to the newest release
dodd rollback --yes   # go back to what you had before the last update
```

Without `--yes`, `dodd rollback` only shows what it would move back.

`npx` does not put `dodd` on your PATH: run `npm install -g @dodd-zone/dodd` once, or
type `npx @dodd-zone/dodd@latest <command>`. The workspace's `start` and `open`
launchers do the same as `dodd start` and `dodd open`.
[docs/maintenance.md](docs/maintenance.md#updating) explains updating and rolling back.

### Install from source

Contributors work from a clone. Make an org folder, clone into it as `dodd-core`,
then run `setup` from the clone and name the org:

```bash
mkdir dodd && cd dodd
git clone https://github.com/Dodd-Zone/dodd.git dodd-core
cd dodd-core
node ops/scripts/dodd.mjs setup --org ..
```

A source install also needs Git and pnpm 9.15.0. The
[setup prerequisites](docs/setup.md#1-prerequisites) explain how to install them.
The workspace's `start.bat` (or `start.sh`) installs the dependencies and runs
the dashboard in development mode. If the clone lives somewhere else, `setup --org <folder>`
offers to link it into that org folder as `dodd-core`.

Whether a job runs is decided by `dodd.config.yaml` (`jobs.<name>.enabled`) or
the switch on System > Jobs. Every Claude job the core ships is off by default, because they
spend tokens.

## Platform and harness support

macOS has never been run or tested, so it is marked unverified everywhere.
The full table, with what each mark rests on, is in
[docs/setup.md](docs/setup.md#platform-and-harness-support).

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Used daily | Used daily |
| Linux, WSL | Self-tested | Self-tested | Self-tested |
| macOS | Unverified | Unverified | Unverified |

## Instructions for Claude

`CLAUDE.core.md` holds the core conventions. A workspace's `CLAUDE.md` imports it,
and any pack's `CLAUDE.fragment.md`, with `@` lines. `CLAUDE.md` in this repo
holds the rules for changing the core itself.

The skills and the admin agent ship as the `dodd` plugin from this repo's
marketplace (`.claude-plugin/marketplace.json`). A workspace enables it in its
`.claude/settings.json`.

## Checks

- `pnpm -r typecheck`
- Self-tests:
  - `pnpm --filter @dodd/run-state selftest`
  - `pnpm --filter @dodd/claude-runner selftest`
  - `pnpm --filter @dodd/jobs selftest`
  - `pnpm --filter @dodd/tasks selftest`
  - `pnpm --filter @dodd/mcp selftest`
  - `pnpm --filter @dodd/lessons selftest`
- `node ops/scripts/leak-scan.mjs`: fails on emails, tokens, personal paths and
  (with a denylist) org terms in tracked files.

CI runs all of the above.

## Contributing and security

Contributions are welcome. Read the [contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md)
first: pull requests go to `stage`, small and with one purpose. Report security problems
privately, as described in the [security policy](https://github.com/Dodd-Zone/.github/blob/main/SECURITY.md),
not in a public issue. Everyone taking part follows the
[code of conduct](https://github.com/Dodd-Zone/.github/blob/main/CODE_OF_CONDUCT.md).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Dodd contributors.
