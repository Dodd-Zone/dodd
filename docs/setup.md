# Setup

From nothing to a running dashboard with your agents connected. Use [Install](#install). Contributors
use [From source](#from-source).

In the paths below, `<org>` is the folder that holds everything:

```
<org>/               ~/dodd by default
  dodd-core/         <core>: an installed release, or a clone of this repository
  dodd/              <workspace>: your content, settings and state
  packages/my-pack/  <pack>, optional
```

The names are yours to choose. The workspace finds the others by relative paths (a pack's `CLAUDE.md`
import, `moduleRoots`), and a core that isn't named `dodd-core` needs the `DODD_CORE` environment
variable. To move a folder later, see [Moving folders](maintenance.md#moving-folders).

## Install

You need Node 24 to 26, on Windows x64, Linux x64 or a Mac. A Mac with Intel needs a Dodd release after 0.66.3 and an npm tool (`@dodd-zone/dodd`)
after 0.2.1. If setup says that there is no Dodd release or no file for `darwin-x64`, install [from source](#from-source).
Install Git 2.25 or newer too: packs, their updates and project folders need it.

```bash
npx @dodd-zone/dodd@latest setup
```

In Windows PowerShell, type `npx.cmd` when `npx` says "running scripts is disabled on this system".

The command line tool ([Dodd-Zone/dodd-cli](https://github.com/Dodd-Zone/dodd-cli)):

1. picks the org folder, `~/dodd` or `--org <folder>`. It asks before it uses a folder that holds something else;
2. downloads the latest release for your platform (`--tag vX.Y.Z` for another one) and checks it: the tag is on
   `main`, the files match `SHA256SUMS`, and with the GitHub CLI signed in also the attestation. Without `gh`
   version 0.2.1 of the tool records `not-checked` and goes on; only [updates](shipping.md#release-artifacts-from-github)
   ask GitHub's public list. A failed check stops the install;
3. installs it in the [versions layout](shipping.md#updating-without-closing-sessions-the-versions-layout), without
   Git, pnpm or a build: `<org>/dodd-core` is a link to `<org>/versions/dodd-core@X.Y.Z`;
4. notes the org in `~/.dodd/installs.json` and runs the core's own setup ([§3](#3-create-a-workspace)).

`--yes` takes the default answers. The options in [§3](#3-create-a-workspace) work here too; `--core` is only for
a clone.

**`dodd` as a command.** `npx` doesn't put it on your PATH: run `npm install -g @dodd-zone/dodd` once, or type
`npx @dodd-zone/dodd@latest <command>`. It works on the org you are in, or on `--org`.
The last lines of setup say how to stop and start Dodd without the short command; from a clone they name its script instead.

**Offline.** Download the platform's tarball, its `.dodd-release.json` and `SHA256SUMS`
([Verify a release by hand](shipping.md#verify-a-release-by-hand)) and pass their folder with `--from <folder>`.
The receipt then says `not-checked-offline` for the check of `main`. With another Node than the release was built
for, the start still fetches one file from GitHub (`ensure-native.mjs`).

**A second install** beside a running one: setup with `--no-start`, then `dodd start --port <free-port>`.

## From source

For contributors. §1 lists the tools, §2 clones, §3 runs setup from the clone. The dashboard then runs in
development mode, and each start installs the dependencies.
Use Node 24 to 26: for these Dodd knows the SQLite file. With another Node, or on a system without a file, you build it yourself, and `ensure-native.mjs` says how.

## 1. Prerequisites

| Tool | Needed for |
| --- | --- |
| Node.js 24 to 26 | Everything. With a newer one you build the SQLite file yourself. |
| Git 2.25 or newer | Packs and their updates, project folders, and a source install. `dodd packs trust` needs 2.29, and on Windows [commits of the workspace](maintenance.md#committing-workspace-content) by Dodd need 2.36. |
| pnpm 10.33.2 | A source install, and to install or update a pack that names npm packages under `dependencies`, such as the Worktrees pack. |
| `lsof`, on macOS | `dodd start`, `stop`, `open` and `update`: it finds the running dashboard. |
| Claude Code, Codex or Antigravity | The agents. Claude jobs run `claude -p`. |
| GitHub CLI (`gh`), signed in | Optional: the GitHub pack, and the attestation check. |

With Corepack (`corepack --version` answers), run `corepack enable`. Without it, install pnpm with
`npm install --global pnpm@10.33.2`. If that fails with `EACCES`, add `--prefix "$HOME/.local"` and put
`$HOME/.local/bin` on your PATH. On a Mac, `xcode-select --install` brings Git.

### Platform and harness support

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Used daily | Used daily |
| Linux | Self-tested | Self-tested | Self-tested |
| WSL | Unverified | Unverified | Unverified |
| macOS | Tested | Tested | Its files only |

- **Used daily:** by the maintainer, on one PC. A first install on a new Windows PC has not been tried by hand.
- **Self-tested:** the self-tests pass, and CI runs them on Ubuntu.
- **Tested:** a [check](shipping.md#macos-ci) walks the whole way on GitHub's Apple silicon Macs: install, start, dashboard in Chromium and in Safari's engine, agent
  programs, jobs, packs, update, rollback, removal. The agent programs are not signed in there, so it proves that Claude Code
  reaches Dodd, that Codex lists it, that the hooks
  run without an error when they are called as the program calls them (of Codex: the one at the start of a session), and that the session record, the guard and the compaction text work;
  not what a model does with it.
  On a Mac with Intel the same way was walked once, in December 2026 with a build made for the test: all of it but update and rollback, which need an older release for Intel.
  Since then each build for Intel is checked and started on such a Mac, and the same check installs, starts and stops the latest release there.
  **Its files only:** Antigravity itself is not started. Nobody has reported daily use on a Mac, a restart or sleep yet: reports are welcome.
- **Unverified:** the commands are written from the code. No current version is tested under WSL.

## 2. Get the core

In the org folder:

```bash
git clone https://github.com/Dodd-Zone/dodd.git dodd-core
cd dodd-core
pnpm install --frozen-lockfile
node ops/scripts/ensure-native.mjs
pnpm -r typecheck
```

`ensure-native.mjs` fetches the SQLite binary when none loads yet, and compares the SHA-256 of the download with the one in the repository.
Behind a proxy set `HTTPS_PROXY`: it does not read `.npmrc`. Keep optional
dependencies on: `esbuild` needs them. The scripts check the pnpm version against `packageManager` in
`package.json` and name the fix when it differs.

## 3. Create a workspace

The npm tool runs this for you. From a clone:

```bash
node ops/scripts/dodd.mjs setup                  # asks you as it goes
node ops/scripts/dodd.mjs setup --yes --org ..   # default answers; `..` is the org folder of the clone
```

| Step | Options |
| --- | --- |
| Picks the org folder: the one named, else the folder that holds a core named `dodd-core`, else `~/dodd`. With `--yes`, a folder that isn't a Dodd org is used only when you name it. | `--org <folder>`, `--core <folder>` |
| Creates the workspace from `templates/workspace/`, with your name and the paths filled in. A new Git repository starts on `main`. | `--ws <org>/<name>`, `--name`, `--git` / `--no-git` |
| Notes the org in `~/.dodd/installs.json`. | |
| Offers the catalog packs; from a clone it only lists them ([§4](#4-optional-a-pack)). One that doesn't run on your system is not installed, and setup says so. When a pack named with `--packs` is missing at the end, the exit code is 1. | `--packs github,widget` or `none` |
| Offers to connect each agent program it finds, and shows the change first. With `--yes` it connects only what `--sync` names. | `--sync claude-code,codex`, `all`, `none` |
| Starts the dashboard, without a question, and opens <http://localhost:38472>. | `--no-start` |

A program without its settings folder isn't found: start it once, then connect it with `dodd sync` ([§6](#6-register-the-mcp-server)),
or run setup again. When setup finds none, it says so. Running setup again is
safe. It adds what is missing and never overwrites a file you have. On Windows, folder names such as `CON` or
`nul.txt` are refused.

`content/` ships with one mission, `content/missions/general/`, where session logs go when no other fits. Keep
`content/`: the MCP server doesn't start without it.

### By hand

Copy `templates/workspace/` into the org folder and edit:

| File | What to change |
| --- | --- |
| `CLAUDE.md` | Your notes. Add `@<pack>/CLAUDE.fragment.md` for a pack. |
| `.claude/settings.json` | The marketplace `path`: the **absolute** path of `<core>`. |
| `dodd.config.yaml` | `identity.name`, then your settings ([configuration.md](configuration.md)). |

Then run `node <core>/ops/scripts/migrate.mjs --ws <workspace> --apply`: it writes Dodd's rules to `.claude/rules/dodd-core.md`.

Leave `start.bat`, `start.sh`, `open.bat` and `open.sh` as they are: with an edited one `dodd start`, `status`,
`stop`, `open` and `update` only name the file and say what to do. They never overwrite it. Settings go into [environment variables](configuration.md#environment-variables). If you make the
workspace a Git repository, ignore `.env`, `.env.*`, `.dodd/`, `.claude/settings.local.json` and `**/_local/`.

## 4. Optional: a pack

Stop the dashboard, then:

```bash
dodd packs install <id>          # shows what it would do
dodd packs install <id> --yes    # does it
```

It needs Git and the versions layout, which every installed release has. It adds the pack to `moduleRoots` in
`dodd.config.yaml`. Then add its `CLAUDE.fragment.md` to the workspace's `CLAUDE.md` with an `@` line, and its plugin
marketplace to `.claude/settings.json`, if it has them.

By hand, for a source install or a pack you write: put it in `<org>/packages/`, run `pnpm install` in it if it has a
`package.json`, and add `- ../packages/<name>/modules` to `moduleRoots`. More in [modules-and-packs.md](modules-and-packs.md).

## 5. Start the dashboard

| Command | What it does |
| --- | --- |
| `dodd start` (`start.bat`, `start.sh`) | Runs Dodd in this window. When it already runs, says so and starts nothing. `--restart` stops it first. |
| `dodd start --background` | Runs it without a window. Returns 0 when the dashboard answers, 2 when a port or another start is in the way. `--timeout <seconds>`: 600 by default. |
| `dodd open` (`open.bat`, `open.sh`) | Opens the browser, and starts Dodd first if needed. `--path /review` opens one page. |
| `dodd status` | What runs, with pid, port and uptime. `--json` for scripts. 0 when the dashboard answers, 3 when it doesn't run, 2 when that can't be read. |
| `dodd logs` | The last lines of the background log; `--lines <n>`, `-f`, `--component dashboard`, `mcp`, `scheduler` or `pack-<id>`. |
| `dodd stop` | Stops this workspace's dashboard and what runs beside it. |

From a clone, `dodd` is `node <core>/ops/scripts/dodd.mjs`, with `--ws <workspace>`.

**Jobs run and agents have their Dodd tools only while Dodd runs.** It does not come back after a restart of the PC
or a sign-out: run `dodd start --background` again. Jobs that were missed are caught up once ([jobs.md](jobs.md)).

**Ports.** The dashboard listens on 127.0.0.1:38472 and the MCP server on 38474. `--port <n>` (before
`DODD_DASHBOARD_PORT`) moves the dashboard, and the MCP server goes to `<n>` + 2. Give the same `--port` to `stop`,
`open`, `update`, `rollback` and `doctor`; it isn't saved. Keep two installs at least 3 ports apart. `DODD_MCP_PORT` sets the MCP
port itself (1024 to 65535, not 38472 to 38475). With one that can't be used, or that another program has, the dashboard
starts without the MCP server, and the start, `dodd status` and `dodd logs` say why.

**Whose dashboard it is.** Each start notes its owner in `.dodd/run/dashboard-owner.json`. `stop`, `--restart` and `open` act only on
this workspace's own dashboard and leave any other program on the port alone. If the owner can't be proven, they
refuse: stop that dashboard in its own window, then start again. When `dodd start` or `dodd stop` can't tell if that dashboard
still runs (after a container was started again, for example), the message names this file. It is safe to delete it when no
dashboard of this workspace runs any more, on this computer or in another container or computer that shares the folder.

**After a crash** the launcher restarts a part that ended, up to five times. A background start also restarts the whole
launcher after 2, 15 and 30 seconds, then stays off and says why in the log. Ten minutes without a fault start the
count again. After any other start, also by `dodd setup` or `dodd open`, nothing restarts the launcher. Stop a background start with `dodd stop`: ending its processes by hand
counts as a crash, and it comes back.

**Logs** are in `<workspace>/.dodd/logs/`, at most 10 files of 5 MB, with secrets masked. On macOS and Linux, a dashboard that `dodd setup`
or `dodd open` started writes to `<workspace>/.dodd/dashboard.log`, where not everything is masked; `dodd logs --component` shows its parts.

**On Windows,** a program that ends everything it started (some agent sessions and CI tools) also ends a background
start. Start Dodd from your own terminal, or let Windows start it:

```powershell
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CurrentDirectory = '<workspace>'
  CommandLine = 'cmd.exe /d /c node "<core>\ops\scripts\dodd.mjs" start --background --ws "<workspace>"'
}
```

### A release artifact

A core folder with `dodd-release.json` and no `.git` is an installed release. It ships its dependencies and the built
dashboard, so it starts without pnpm or Git, and edits to its source change nothing. If its build doesn't match its
manifest, the start refuses and asks you to install the release again. A clone runs `next dev`.

## 6. Register the MCP server

One server for all sessions of your user, at `http://127.0.0.1:38474/mcp`. Setup offers this; by hand:

```bash
dodd sync claude-code        # also codex, antigravity
dodd sync claude-code --dry-run
```

For Claude Code it shows the change and asks. **For Codex and Antigravity it writes at once:** look first with `--dry-run`. `dodd sync` runs `claude-sync.mjs`, [`codex-sync.mjs`](codex.md) or
[`agy-sync.mjs`](antigravity.md), or the [agent-integration pack](agent-integration.md) when you have it. Don't add the
server to a repository's `.mcp.json`.

- **Check it:** in a new Claude Code session `/mcp` lists `dodd` as connected.
- **A second install:** the entry is per user. A sync with `DODD_MCP_PORT=<n + 2>` moves every session to that install;
  a sync without it moves them back.
- **Without the dashboard:** `claude-sync.mjs --only mcp --stdio --ws <workspace>` starts a server for each session.
- **No connection** in a session: `dodd log write` still saves its log ([tasks-and-mcp.md](tasks-and-mcp.md#without-the-mcp-server-dodd-log-write)).
- **A settings file that can't be read** is named and left as it is. Repair it and sync again.
- The server refuses to start without `DODD_HOME`, without `<workspace>/content`, or on the core folder.

## 7. The plugin

The `dodd` plugin (the `dodd:*` skills, the `dodd:admin` agent and the hooks) loads in Claude Code sessions that start in
the workspace, through its `.claude/settings.json`. `/plugin` lists it as enabled.

- **Dodd's rules** are in `<workspace>/.claude/rules/dodd-core.md`, a copy of `<core>/CLAUDE.core.md`, and load without a question.
  Your rules go into `CLAUDE.md`. In a workspace under Git, commit the file. `/memory` shows what was loaded. What an update does with it: [below](#dodds-rules-and-updates).
- **A pack's rules** are outside the workspace, so Claude Code asks **"Allow external CLAUDE.md file imports?"** at the first start and preselects No.
  Choose Yes. It doesn't ask again: after a No, switch on "External CLAUDE.md includes" in `/config` and start a new session.
- After an update of a profile with an older copy, run `claude plugin update dodd@dodd` and restart Claude Code.
- For sessions in any folder, use [attach](attach.md): `dodd sync claude-code --attach`, once. What works there, for each agent: [the table](attach.md#what-works-in-any-folder).

### Dodd's rules and updates

An update writes `.claude/rules/dodd-core.md` again when the rules changed. `dodd update` says so at its end, with what is left to do: `git add` or a commit, and
`dodd sync codex` or `dodd sync antigravity` for whoever uses them. The first update to a Dodd that has this file doesn't say it yet: the Dodd from before writes that screen. Its log has the lines.

The first line of the file names the Dodd that wrote it. What happens to a file that is there already:

| The file | An update, `dodd setup` and `migrate.mjs` |
| --- | --- |
| From an older Dodd, or from the same version with other rules, not edited | write it again |
| From a newer Dodd (another computer, or after a rollback) | leave it and say so. Update this Dodd; it writes the file again once it has caught up |
| Holds only its first line | leave it: [that is how you do without the rules](#to-do-without-dodds-rules) |
| Edited, or with a Git merge conflict | leave it; doctor and Health say so. Move your text to `CLAUDE.md`, delete the file, run `migrate.mjs --apply` |
| This Dodd's rules, with a damaged or missing first line | repair the line |

`dodd setup` leaves your part of this to the update: when `CLAUDE.md` still has the old import, or you have a file of your own named `.claude/rules/dodd-core.md`, it changes neither and prints the `migrate.mjs` command to run.

If a file from a newer Dodd is wrong, or you want the older rules after a rollback: delete it and run `node <core>/ops/scripts/migrate.mjs --ws <workspace> --apply`.

What the first update does with the line in `CLAUDE.md` that imported the rules (`@../dodd-core/CLAUDE.core.md`):

| The line | What happens |
| --- | --- |
| Untouched | It imports `.claude/rules/dodd-core.md` now. The rest of `CLAUDE.md` stays |
| Another path to a `CLAUDE.core.md` of Dodd, or one that leads nowhere | The same. In a workspace where the path led nowhere, the rules are there again |
| Removed | `CLAUDE.md` stays. The rules load all the same, from the new file |
| Leads to your own version of the rules, or they stand in `CLAUDE.md` as text | Nothing changes, and no file is written. Your version is known by its name `CLAUDE.core.md` or by the title `# Dodd — AI Operations Center` |
| Leads to another file, which imports Dodd's | `CLAUDE.md` stays. The file is written, so the rules load twice. Doctor names the other file |

The file is written also when the rules load from another place, for example `~/.claude/CLAUDE.md`, a folder above or a rules file of yours. Then they load twice. Doctor names that file: take the rules out of it.

If you import your own version later, beside the file, both load: doctor, Health and the next update say so. Take one of them away, with its line in `CLAUDE.md`.

#### To do without Dodd's rules

Put a `.claude/rules/dodd-core.md` into the workspace that holds only this line, before or after the update that brings the file:

```
<!-- Dodd's own rules -->
```

It has to be the first line. If the file is there already, delete everything below it. No update, `dodd setup`, `migrate.mjs` or sync writes over such a file. A line in `CLAUDE.md` that imports Dodd's `CLAUDE.core.md` is changed to the file by the update, so no rules load through it; the rest of `CLAUDE.md` stays. Rules that come from another place still load: your own version in `CLAUDE.md`, a file that it imports, `~/.claude` or a folder above. Save the file as UTF-8: in Windows PowerShell 5 a plain `>` writes UTF-16, and Dodd then takes it for a file of yours. There, use `Set-Content -Encoding utf8 .claude\rules\dodd-core.md "<!-- Dodd's own rules -->"`. To have the rules again, delete the file and run `node <core>/ops/scripts/migrate.mjs --ws <workspace> --apply`.

**Status line.** `dodd sync claude-code` also sets a status line: model, folder, context used, and each usage limit with the
time until it resets. A status line you already have keeps running inside it, and `--undo` puts it back alone. It stores the limits for the
[model advisor](lessons.md#the-model-advisor); only Claude Code in a terminal sends them.

## 8. Optional: local external MCP bridge

One local bridge to an MCP server elsewhere, on `http://127.0.0.1:38475/mcp`. Off by default. Set these in the environment
of the dashboard's start, from a protected source (not the workspace `.env`), at every start:

```text
DODD_MCP_BRIDGE=1
DODD_MCP_BRIDGE_URL=https://mcp.example.test/api/mcp
DODD_MCP_BRIDGE_TOKEN=<local random token>
DODD_MCP_BRIDGE_HEADERS={"Authorization":"Bearer <upstream key>"}
```

Clients send `Authorization: Bearer <local random token>`. The bridge answers only this PC, refuses browsers, redirects and
bodies over 1 MiB, passes on no cookies, and ends a stream after five minutes. The dashboard restarts it after a crash.
`node <core>/ops/scripts/mcp-status.mjs` checks it with `DODD_MCP_BRIDGE_TOKEN` set; `--tool <name>` really calls that tool.

## 9. Optional: secrets in `.env`

Copy `<core>/.env.example` to `<workspace>/.env` and fill in what your packs use. Variables of the dashboard itself, such as
`DODD_SCHEDULER`, belong in the shell. [configuration.md](configuration.md) lists every variable and who reads it.

## 10. Turn jobs on

Switch a job on in System > Jobs or with `jobs.<name>.enabled` in `dodd.config.yaml`. From the start these run, and none costs
tokens: `lessons-intake`, `maintenance-review`, `proposals-intake` and `release-check`. Claude jobs cost tokens: map their
capabilities, set their module config, and try them with **Run now** first ([jobs.md](jobs.md)).

## Updating the core

```bash
dodd update           # the newest release of the core and packs; restarts the dashboard
dodd rollback --yes   # back to the releases before, after `dodd stop`; without --yes it only shows it
```

[Updating](maintenance.md#updating) has the rest.

## A second, throwaway workspace

```bash
DODD_SCHEDULER=0 node <core>/ops/scripts/dodd.mjs start --ws <test-workspace> --port <free-port>
```

`<test-workspace>` is a copy of `templates/workspace/`. `DODD_SCHEDULER=0` keeps its jobs off. For Next development by hand:

```bash
DODD_HOME=<test workspace> DODD_SCHEDULER=0 DODD_DIST_DIR=.next-ui pnpm --filter @dodd/control-plane exec next dev -H 127.0.0.1 -p <free port>
```
