# Dodd documentation

Dodd is a local operations platform for one person's AI-assisted work. It has
four parts:

- a markdown content tier: missions, sessions, vault, projects, the
  inbox (brain dump) and tasks;
- a scheduler for recurring jobs, which runs node scripts and `claude -p` runs;
- a Next.js dashboard to read and drive all of it;
- a Claude Code plugin and an MCP server, so Claude sessions can use it too.

The core (this repository) is code only. Your content, config, secrets and
machine state live in a separate workspace folder. Org-specific modules come
from packs that the workspace loads.

| Document | Read it when |
| --- | --- |
| [setup.md](setup.md) | You are installing Dodd on a machine, creating a workspace, or moving one. |
| [architecture.md](architecture.md) | You want to know how the pieces fit: processes, data on disk, caches, safety rails. |
| [configuration.md](configuration.md) | You are editing `dodd.config.yaml`, `content.yaml`, `views.yaml`, `.env` or environment variables. |
| [dashboard.md](dashboard.md) | You want the pages, shortcuts and HTTP API of the dashboard. Each page has a file in [dashboard/](dashboard/README.md). |
| [widget.md](widget.md) | You want Dodd's health at a glance: the always-on-top widget and the band above the Claude prompt, how they start, and what they read. |
| [tasks-and-mcp.md](tasks-and-mcp.md) | You use tasks, the brain dump, decisions, or the Dodd MCP server from Claude. |
| [state-outcomes.md](state-outcomes.md) | You want to know what a fresh clone of a workspace shows after decisions, knowledge updates and lessons are settled, and what only a private restore brings back. |
| [lessons.md](lessons.md) | You write lessons, or want to know how the plugin hooks inject them into sessions. |
| [activation.md](activation.md) | You want to know how workspace skills, Stop-hook checks and project apps are held at the revision you approved. |
| [jobs.md](jobs.md) | You are writing, scheduling, running or debugging a job. |
| [modules-and-packs.md](modules-and-packs.md) | You are adding a module, or a pack of org-specific modules and skills. |
| [maintenance.md](maintenance.md) | Something is broken, you are backing up, cleaning up, or moving folders. |
| [worktrees.md](worktrees.md) | You change code in a repo: `dodd wt` is the Worktrees pack's command; what the core keeps without it. |
| [attach.md](attach.md) | You want Dodd (its everywhere text, plugins, skills and environment) in Claude Code and Codex sessions started in any folder, a profile home included, while the full workspace rules stay in the workspace. |
| [agent-integration.md](agent-integration.md) | You want to know which pack runs `dodd sync` and the sync scripts, and what happens when it is absent or off. |
| [codex.md](codex.md) | You use Codex in a workspace: `codex-sync` registers the Dodd MCP server and generates `AGENTS.md`; what works under Codex and what does not yet. |
| [antigravity.md](antigravity.md) | You use Google Antigravity in a workspace: `agy-sync` installs the `dodd` plugin (MCP server, hooks, skills, subagent, content rule) and generates `AGENTS.md`. |
| [shipping.md](shipping.md) | You change the core: where a change goes, the PR, releasing, upgrading other installs. |
| [project-hub.md](project-hub.md) | You give a project page widgets, configure feeds and triggers on this machine, or want to know what a granted project view may write. |
| [project-context.md](project-context.md) | You configure scoped project knowledge, read it through an existing agent, or review/apply a versioned update. |
| [licences.md](licences.md) | You want the licences of the fonts and libraries in a download, or the rules for contributors. |

Elsewhere in the repository:

- `CLAUDE.core.md`: the conventions Claude follows inside a workspace.
- `CLAUDE.md`: rules for working on the core code itself.
- `.env.example`: every key a workspace `.env` can hold, and who reads it.
- `templates/workspace/`: the starting point for a new workspace.
