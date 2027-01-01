<div align="center">

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/banner-phone-dark.svg">
  <img src="docs/assets/banner-dark.svg" width="100%" alt="Dodd. Many projects. One starting point.">
</picture>

<p>
  <a href="https://dodd.zone/"><b>Website</b></a> ·
  <a href="#quick-start"><b>Setup</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a> ·
  <a href="https://github.com/Dodd-Zone/dodd/releases"><b>Releases</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

</div>

**Switch between Claude Code, Codex and Antigravity without explaining your work again.** Dodd keeps your projects, tasks and what you learned in plain files on
your computer. Every agent reads the same files. Before you stop, one command writes down where the work stands, and the next agent goes on from there.

<picture>
  <source media="(max-width: 640px)" srcset="docs/assets/workspace-compact-dark.svg">
  <img src="docs/assets/workspace-dark.svg" width="100%" alt="Claude Code, Codex, Antigravity and an agent running in T3 Code can read project context and work records using local MCP or workspace access. They can record progress and handoffs, and suggest lessons for your review.">
</picture>

<img src="docs/assets/overview.webp" width="100%" alt="The Overview of Dodd in a browser window and on a phone, with made-up projects: decisions that wait, overdue tasks, projects that need attention and the next seven days.">

**Even Luffy uses Dodd.** He hasn’t found the One Piece yet, but he always finds Zoro. The Overview shows what waits for you, on the computer and, once you have [set up a way to it](#quick-start), on the phone. [Take the tour](https://dodd.zone/tour/) to see the other pages.

**For you if** you use coding agents on several projects and lose time telling each one what the last one did.
**Not for you if** you want something for a team (Dodd is for one person, on one computer at a time), or if you use one agent on one project: its own notes file does that.

Dodd adds its rules, lessons and tools to each session, so sessions use more tokens than without it.

## Quick start

You need **[Node.js](https://nodejs.org) 24 to 26**. Install **[Git](https://git-scm.com)** 2.25 or newer too: packs and project folders need it. Dodd runs on Windows x64, Linux x64
and macOS, and is tested on all three. Does something not work on your computer? [Tell us](https://github.com/Dodd-Zone/dodd/issues/new?template=bug_report.yml).

```bash
npx @dodd-zone/dodd@latest setup
```

In Windows PowerShell, type `npx.cmd` in place of `npx` when it says "running scripts is disabled".

Setup downloads and checks the release, creates your workspace in `~/dodd/dodd` (on Windows `C:\Users\<you>\dodd\dodd`), and offers packs and a connection to the agents you have started before. It asks before each of these.
At the end it starts the dashboard at <http://localhost:38472> without asking. Run it again at any time: it adds what is missing and never overwrites your files.

**Then:**

1. Open the workspace folder in Claude Code. With a pack that brings rules of its own it asks "Allow external CLAUDE.md file imports?" and has **No** chosen: choose **Yes**, or it will not know the pack's rules.
2. Type: *"Add my project at `<folder>` to Dodd and make a task for what I want to do next."* You see both on the dashboard.
3. At the end type `/dodd:handoff`. In your next session, in any agent, say *"go on where the last session stopped"*.

> [!IMPORTANT]
> **Dodd does not start by itself after a restart of the computer.** While it is off, no job runs and your agents have no Dodd tools. Start it with
> `npx @dodd-zone/dodd@latest start --background`.

- **The short command `dodd`** is used from here on. Run `npm install -g @dodd-zone/dodd` once to get it, or type `npx @dodd-zone/dodd@latest` in its place.
- **Work from any folder:** you don't have to start your agent in the workspace. Run `dodd sync claude-code --attach`, `dodd sync codex --attach` or `dodd sync antigravity` once, keep Dodd running, and
  use your agent in your own projects as usual. What works in which agent: [docs/attach.md](docs/attach.md).
- You said no to connecting an agent, or installed one later? Start that agent once, then run setup again.
- **On your phone:** Dodd has no sign-in and answers only on this computer. To open it on a phone, set up a private way to this computer yourself, one that asks for a sign-in.
  Never open its port to the internet. Which names Dodd accepts: [Safety rails](docs/architecture.md#safety-rails). The icon for the home screen: [docs/dashboard/phone.md](docs/dashboard/phone.md).
- Jobs that would cost tokens are off until you switch them on.
- Other ways to install, from source or without a network, and what to do if a step fails: [docs/setup.md](docs/setup.md).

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
<sub>Review suggested lessons before they are used. Agents correct project knowledge themselves: the history keeps the old text, and changes to rules for agents wait for you.</sub>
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

## Update and roll back

```bash
dodd update                 # the newest release; restarts the dashboard
dodd update --check         # what would change and what blocks it; changes nothing
dodd rollback               # what going back would do; changes nothing
dodd stop                   # going back needs the dashboard stopped
dodd rollback --yes         # back to the releases before the last update
dodd start --background
```

What the update migrated in your workspace stays migrated, unless you add `--revert-migrations`.

**Update now** in the dashboard does the same. An update installs the new release beside the old one, so a failed one leaves you where you were.
[More about updates](docs/maintenance.md#updating).

## If something is wrong

`dodd doctor` checks the install and changes nothing. Then see [Troubleshooting](docs/maintenance.md#troubleshooting), or
[open an issue](https://github.com/Dodd-Zone/dodd/issues).

## Platform and harness support

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Used daily | Used daily |
| Linux | Self-tested | Self-tested | Self-tested |
| WSL | Unverified | Unverified | Unverified |
| macOS | Tested | Tested | Its files only |

What each mark rests on: [docs/setup.md](docs/setup.md#platform-and-harness-support).

## Packs

Optional parts. Setup offers them; later run `dodd packs install <id>` to see what it would do, and again with `--yes` while the dashboard is stopped.

| Pack | What it adds | Id |
| --- | --- | --- |
| [GitHub](https://github.com/Dodd-Zone/dodd-pack-github) | Review requests, your pull requests and issues | `github` |
| [Worktrees](https://github.com/Dodd-Zone/dodd-pack-worktree-monitoring) | `dodd wt` and a list of every worktree | `worktree-monitoring` |
| [Agent integration](https://github.com/Dodd-Zone/dodd-pack-agent-integration) | Git checks, and `dodd sync <agent> --uninstall`, which puts an agent's settings back as they were | `agent-integration` |
| [Workspace Automation](https://github.com/Dodd-Zone/dodd-pack-workspace-automation) | Scheduled commits of your workspace | `workspace-automation` |
| [Health Widget](https://github.com/Dodd-Zone/dodd-pack-widget) | A bar on Windows with what needs you | `widget` |

## Documentation

[docs/README.md](docs/README.md) lists all pages. The three to know: [Setup](docs/setup.md), [Maintenance](docs/maintenance.md) and
[How Dodd is built](docs/architecture.md).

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
