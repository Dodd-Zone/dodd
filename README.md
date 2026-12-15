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

These steps start from a fresh clone and are written for Windows.
[docs/setup.md](docs/setup.md) has the full steps and the macOS and Linux commands.
Dodd has no `init` command yet: you copy a template and edit a few paths.

1. Clone the repository and install it. Put the clone in an org folder of your own, next to
   where your workspace will go:

   ```bash
   git clone https://github.com/Dodd-Zone/dodd.git dodd-core
   cd dodd-core
   ```

   Set up Node 24 or newer and pnpm 9.15.0 using the [setup prerequisites](docs/setup.md#1-prerequisites).
   Run `pnpm install --frozen-lockfile` in this repo, then
   `node ops/scripts/ensure-native.mjs`. The script fetches the SQLite binary
   when an `.npmrc` sets `ignore-scripts=true`.
2. Copy `templates/workspace/` to a folder of your own, next to the clone, then:
   - create `content/` in it;
   - edit the paths in its `start.bat`, `CLAUDE.md` and `.claude/settings.json`;
   - edit its `dodd.config.yaml`.
3. Run the workspace's `start.bat`. It sets `DODD_HOME` and starts the dashboard
   from this repo, and the scheduler runs inside it. Open
   <http://localhost:38472>.
4. Register the MCP server once, at user level:
   `claude mcp add --scope user dodd -e DODD_HOME=<workspace folder> -- node <this checkout>/services/mcp/bin/dodd-mcp.mjs`

Whether a job runs is decided by `dodd.config.yaml` (`jobs.<name>.enabled`) or
the switch on System > Jobs. Every Claude job the core ships is off by default, because they
spend tokens.

## Platform and harness support

macOS has never been run or tested, so it is marked unverified everywhere.
The full table, with what each mark rests on, is in
[docs/setup.md](docs/setup.md#platform-and-harness-support).

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Self-tested locally | Self-tested locally |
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
