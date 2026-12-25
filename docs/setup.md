# Setup

This guide covers a new machine, from nothing to a running dashboard with the
MCP server and the plugin registered. It also covers updating the core and moving
a workspace.

There are two ways to get the core:

- **[Install](#install)** a release with the npm CLI. The core needs only Node
  (packs still need git in this release); this is the way for everyone who uses Dodd.
- **[From source](#from-source)**: a git clone, for contributors.

In the paths below:

- `<core>` is your core folder, `<org>/dodd-core`: an installed release or a clone of
  this repository;
- `<workspace>` is your workspace folder;
- `<pack>` is an optional org pack.

Keep them together in one org folder. That is what the template's relative paths
assume:

```
dodd_org/            the org folder
  dodd-core/         <core>
  dodd/              <workspace>
  packages/
    my-pack/         <pack>, optional
```

The names are yours to choose. The workspace's relative paths (the `CLAUDE.md`
imports, `moduleRoots`) must match them, and a core not named `dodd-core` needs the
`DODD_CORE` environment variable. An install
in another layout moves into this one with `move-workspace.mjs`
([maintenance.md](maintenance.md), "Moving folders").

## Install

You need Node 24 or newer, on Windows x64, Linux x64 or macOS on Apple silicon
(macOS is unverified). Then:

```bash
npx @dodd-zone/dodd@latest setup
```

Windows PowerShell can refuse `npx` with "running scripts is disabled on this system":
type `npx.cmd` instead, or use `cmd`.

The CLI (`@dodd-zone/dodd` on npm, from the
[Dodd-Zone/dodd-cli](https://github.com/Dodd-Zone/dodd-cli) repository):

1. picks the org folder, `~/dodd` or the one you pass with `--org <folder>`, and asks
   before using a folder that exists and holds something other than Dodd;
2. downloads the latest core release from GitHub Releases, which must carry this
   platform's files (`--tag vX.Y.Z` for another one), and verifies it: the tag is on `main`, the
   tarball and its manifest match the release's `SHA256SUMS`, and, when the GitHub
   CLI (`gh`) is installed and signed in, the tarball's attestation. Without `gh`,
   the attestation is recorded as `not-checked` and the install goes on; a failed
   check stops it;
3. installs the release in the [versions layout](shipping.md#updating-without-closing-sessions-the-versions-layout),
   with no git, no pnpm and no build:

   ```
   <org>/dodd-core                  link to versions/dodd-core@X.Y.Z
   <org>/versions/dodd-core@X.Y.Z/  the release, with its install receipt
   <org>/versions/state.json        which release is current
   <org>/versions/cache/            the downloaded files and what was checked
   ```

4. records the org in `~/.dodd/installs.json`, and hands over to the core's own
   setup, which creates the workspace `<org>/dodd` and does the rest
   ([§3](#3-create-a-workspace)).

`--yes` takes the default answers; any option the CLI does not know goes to the
core's setup. Offline, download the release files first (the platform's tarball,
its `.dodd-release.json` and `SHA256SUMS`; [shipping.md](shipping.md#verify-a-release-by-hand))
and pass their folder with `--from <folder>`. The receipt then records the on-`main`
check as `not-checked-offline` and the attestation as `not-checked` (offline source).

`npx` does not put `dodd` on your PATH: run `npm install -g @dodd-zone/dodd` once, or
type `npx @dodd-zone/dodd@latest <command>`. `dodd <command>` runs the core's entry
point, `<org>/dodd-core/ops/scripts/dodd.mjs`, for the org you are in (or `--org`):
`dodd start`, `dodd stop`, `dodd status`, `dodd logs`, `dodd open`, `dodd update`, `dodd rollback`,
`dodd doctor`. Read on
from [§3](#3-create-a-workspace); §1 and §2 are for source installs.

Setup has no `--port`: it starts the dashboard on 38472 when it is done. For a second
install beside a running one, pass `--no-start` (or set `DODD_NO_BROWSER=1`, which
starts nothing), then `dodd start --port <free-port>`
([§5](#5-start-the-dashboard)).

The installed core needs no git and no pnpm, to run or to update. Packs do in this
release: a catalog pack installs with git ([§3](#3-create-a-workspace), step 5), and
`dodd update` updates packs with git too. Without git it does not see them and leaves
them as they are, with no warning. pnpm is needed only for a pack, new or
updated, that has a `pnpm-lock.yaml` and names `dependencies` in its `package.json`
([maintenance.md](maintenance.md#updating)). setup also offers `git init` for the workspace when it finds git.

## From source

Contributors run the core from a clone. It needs the tools in §1; §2 clones it
and §3 runs setup from the clone. The dashboard then runs in development mode
(`next dev`), and the workspace launchers install the dependencies on every start.

## 1. Prerequisites

| Tool | Why | Check |
| --- | --- | --- |
| Node.js 24 or newer | Everything runs on Node. Node 22 and 23 still start, but `doctor.mjs` and `upgrade.mjs` warn and CI no longer tests them. | `node --version` |
| pnpm 10.33.2, source installs | The monorepo package manager pinned in `package.json`. An installed release needs it only for a pack that runs with npm packages of its own (a `pnpm-lock.yaml`, and `dependencies` in its `package.json`). | `pnpm --version` in the core checkout |
| Git, source installs and packs | To get and update a clone of the core. With an installed release, the core needs no git, but packs install and update with it in this release. | `git --version` |
| Claude Code CLI | Claude jobs run `claude -p`. The MCP server and plugin are for Claude Code sessions. | `claude --version` |
| GitHub CLI, optional | The [GitHub pack](modules-and-packs.md#a-pack) uses `gh` for reviews, assigned issues and PR drift. Sign in with `gh auth login`. | `gh auth status` |

Dodd is written for Windows, macOS and Linux, but macOS has never been run or
tested; see [Platform and harness support](#platform-and-harness-support). The
workspace launchers come in pairs:
`start.bat` / `open.bat` for Windows, `start.sh` / `open.sh` for macOS and Linux.
On a Mac, you can install Node with `brew install node`. Git comes with the
Xcode command line tools (`xcode-select --install`), and `lsof` ships with macOS.
Use `start.sh` in place of `start.bat` on a Mac.

If `corepack --version` succeeds, run `corepack enable` so the pnpm shim picks up
the version in the core checkout. [Node.js stopped bundling Corepack in v25](https://nodejs.org/docs/latest-v25.x/api/corepack.html).
If Corepack is absent, install the pinned version with npm:

```bash
npm install --global pnpm@10.33.2
```

On macOS or Linux, the official Node installer can leave npm's global prefix
(check with `npm prefix -g`) writable only by an administrator. If the global
install fails with `EACCES`, use Node from a user-level version manager, or
install pnpm into a prefix you own:

```bash
npm install --global --prefix "$HOME/.local" pnpm@10.33.2
export PATH="$HOME/.local/bin:$PATH"
```

Add that PATH line to your shell's startup file so future terminals can find
pnpm. See [npm's guide to global install permissions](https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally/).

### Platform and harness support

| | Claude Code | Codex | Antigravity |
| --- | --- | --- | --- |
| Windows | Used daily | Used daily | Used daily |
| Linux, WSL | Self-tested | Self-tested | Self-tested |
| macOS | Unverified | Unverified | Unverified |

- **Used daily:** the maintainer runs Dodd with this harness on this platform
  every day, and the self-tests pass there too. CI has no Windows job, so there
  is no public run to link, and no one has rehearsed a full fresh-clone install
  on a second machine yet.
- **Self-tested:** the self-tests and the sync scripts (`codex-sync`, `agy-sync`)
  pass on disposable workspaces, and CI runs the self-tests on Ubuntu.
- **Unverified:** never run. The macOS commands in this guide are written from
  the code, not from a Mac. CI has a macOS job, but it is off until the
  repository variable `MACOS_CI` is set to `1` (docs/shipping.md, "macOS CI").
  Reports and fixes are welcome.

## 2. Get the core

This step is for source installs; [Install](#install) has already put the core in
place. Create the org folder if it does not exist. From inside it, clone the repository:

```bash
git clone https://github.com/Dodd-Zone/dodd.git dodd-core
```

From a bundle file (a single-file copy of the repository with full history), made
on another machine with `git bundle create dodd-core.bundle --all`:

```bash
git clone dodd-core.bundle dodd-core
```

Then check that pnpm reports `10.33.2` and install the dependencies:

```bash
cd dodd-core
pnpm --version
pnpm install --frozen-lockfile
node ops/scripts/ensure-native.mjs
```

The first install in a checkout that used pnpm 9 may ask to recreate
`node_modules` for the new store. Stop any processes using that checkout and
run the install in an interactive terminal so you can confirm the prompt.
Other checkouts can continue using their existing store.

The dashboard launcher and maintenance scripts check the pnpm version before
installing source dependencies. They read the `packageManager` pin from the
checkout being installed, including when an updater prepares another version
or a pack. If the selected pnpm reports a different version, enable Corepack
or use the `npm install --global pnpm@<version>` command from the error, then
retry from that checkout. On Windows the scripts prefer the installed npm
entry point when available, so update that installation if it reports an older
version.

The root `package.json` allows only `better-sqlite3` to run dependency build
scripts. It skips the `esbuild` install script because the platform binary
ships as an optional dependency. Keep optional dependencies enabled.

`ensure-native.mjs` matters when your `~/.npmrc` (or a project `.npmrc`) sets
`ignore-scripts=true`. pnpm then skips the install script that downloads
better-sqlite3's native binary, and the scheduler and job history fail with
"Could not locate the bindings file". The script fetches the binary and does
nothing when it is already there. `apps/control-plane/start.bat` runs it on every
start.

Check the install:

```bash
pnpm -r typecheck
```

## 3. Create a workspace

`setup` creates the org folder and the workspace, then offers packs, the
harness integration and the dashboard. The npm CLI runs it for you
(`npx @dodd-zone/dodd@latest setup`). From a clone, run it from the core:

```bash
node ops/scripts/dodd.mjs setup              # asks before each step
node ops/scripts/dodd.mjs setup --yes        # default answers, no questions
```

In order, it:

1. Checks for Node 24 or newer on Windows, Linux or macOS.
2. Picks the org folder:
   - `--org <folder>` if you pass one;
   - else the folder that holds the core when the core folder is named `dodd-core`;
   - else `~/dodd`.

   It asks before using a folder that exists and is not a Dodd org. With `--yes`,
   it uses such a folder only when `--org` names it. A folder that only holds this
   core's clone counts as an org once it has a versions layout or is in
   `~/.dodd/installs.json`; otherwise setup asks, and `--yes` needs `--org`. The
   org is never the core itself or inside it, and holds the core only as
   `dodd-core`. When the core is a clone somewhere else, setup offers to link
   `<org>/dodd-core` to it. setup sets up the core it runs from, or `--core`; it
   ignores `DODD_CORE` and `DODD_HOME`.
3. Creates the workspace `<org>/dodd` (or `--ws <org>/<name>`; never `dodd-core`,
   `versions` or `packages`). On every platform the org and workspace folders
   setup creates must avoid Windows device names such as `CON` or `nul.txt` and
   colons (`nul:`). On Windows this also applies to their parent folders and
   `--core`. Setup conservatively excludes `COM0` and `LPT0` for consistency
   with backup validation across Windows versions. Setup copies files from
   `templates/workspace/`:
   - `.claude/settings.json` gets the absolute marketplace path of
     `<org>/dodd-core`;
   - `dodd.config.yaml` gets your name (`--name`);
   - `CLAUDE.md` imports `../dodd-core/CLAUDE.core.md`;
   - it writes `content/` and a `.gitignore`.

   The `start` and `open` launchers are copied unchanged. They find the core at
   `../dodd-core`, and the dashboard refuses launchers that differ from the
   template. If git is installed, setup offers `git init` for the workspace
   (`--git` / `--no-git`).
4. Records the org in `~/.dodd/installs.json`. The `dodd` command from npm uses it
   to find the core when you run it outside the org folder. A file setup cannot
   read, or one of another schema, is left alone and setup stops before writing
   anything. Another dodd run holding the record's lock stops setup at this step,
   after the workspace is made; run setup again when it is done. Orgs are matched
   and stored by their real path.
5. Offers the catalog packs (`--packs github,widget`, or `none`). A pack installs
   with `dodd packs install`, which needs the versions layout and git. setup adds
   the pack's `moduleRoots` line and its `CLAUDE.fragment.md` import. For a core
   outside the layout, it points you to the manual steps in §4.
6. Connects each harness it finds: Claude Code (`~/.claude` or
   `CLAUDE_CONFIG_DIR`), Codex (`~/.codex` or `CODEX_HOME`) and Antigravity
   (`antigravity/` or `config/` in `~/.gemini`, or in `AGY_HOME`,
   `ANTIGRAVITY_HOME` or `GEMINI_HOME`). It runs `claude-sync`, `codex-sync` or `agy-sync` with
   `--dry-run`, shows the changes and applies them only after your yes. `--sync
   claude-code,codex` picks the harnesses (`all`, `none`). With `--yes`, setup
   changes harness config only for the harnesses `--sync` names. §6 and §7
   describe what the sync writes.
7. Starts the dashboard with `dodd open` and opens <http://localhost:38472>.
   `--no-start` skips this step. With `DODD_NO_BROWSER=1`, setup starts nothing
   and only prints the URL.

Running setup again is safe. It adds the files that are missing and never
overwrites a file the workspace already has. Only a hand-copied
`.claude/settings.json` that still holds the template's placeholder gets the path
filled in. setup names any template file you changed, and a changed launcher is
worth restoring.

The template ships `content/` with one mission in it, `content/missions/general/`,
where session logs go when no other mission fits. Keep `content/`: the MCP server
refuses to start without it. The template also ships `.claude/rules/content.md`,
the content conventions (the folder-first table and the mission lifecycle). Claude Code loads it
only when a session touches a file under `content/`. The dashboard creates the
other content folders and `.dodd/` when it first needs them.

### By hand

Without setup, copy `templates/workspace/` into the org folder and edit four
files:

| File | What to change |
| --- | --- |
| `start.bat` (Windows), `start.sh` (macOS, Linux) | Nothing when the core is `dodd-core` in the same org folder. Otherwise set the `DODD_CORE` environment variable; an edited launcher is refused. `open.bat` and `open.sh` work the same way. |
| `CLAUDE.md` | The `@` import line. Point it at `<core>/CLAUDE.core.md`, relative or absolute. Add `@<pack>/CLAUDE.fragment.md` for a pack. |
| `.claude/settings.json` | The marketplace `path`. It must be the **absolute** path of `<core>` (forward slashes work on Windows). |
| `dodd.config.yaml` | Your `identity.name`, then any module values, the capability map, and which jobs run. See [configuration.md](configuration.md). |

The workspace holds secrets in `.env` and machine state in `.dodd/`. If you make it
a git repository, add this `.gitignore` before the first commit:

```
.env
.env.*
.dodd/
.claude/settings.local.json
**/_local/
```

## 4. Optional: a pack

A catalog pack has an installer. It needs git and the
[versions layout](shipping.md#updating-without-closing-sessions-the-versions-layout), which every
installed release has:

```bash
dodd packs install <id>     # for example: github
```

It installs the pack's release and adds its modules folder to `moduleRoots`; then do steps 4 and 5
below. A release checkout you already have is registered with `dodd packs add <path>`. A pack from
another repository is looked at and trusted first ([modules-and-packs.md](modules-and-packs.md)).

By hand (a source install outside that layout, or a pack you are writing):

1. Clone or copy the pack into the org folder's `packages/`.
2. Run `pnpm install` inside it if it has a `package.json`.
3. Add its modules folder to `dodd.config.yaml`:

   ```yaml
   moduleRoots:
     - ../packages/my-pack/modules
   ```

4. Add its CLAUDE fragment to the workspace `CLAUDE.md` with an `@` line.
5. Add its plugin marketplace to `.claude/settings.json`, the same way as the core's.

See [modules-and-packs.md](modules-and-packs.md).

## 5. Start the dashboard

`start.bat` and `start.sh` default to port 38472. Standard `start`, `open` and
`update` accept `--port <number>` (or `--port=<number>`); the option overrides
`DODD_DASHBOARD_PORT`, which otherwise defaults to 38472. While this workspace's dashboard
runs, `start` says so with its address and starts nothing; `start --restart` stops it
first. A restart first asks this workspace's supervisor to stop. If cooperative stop is unavailable, fallback requires a
stock-launcher receipt matching this workspace, port and current OS process
identity, with the listener in that launcher's tree. Another workspace or a
foreign listener is left running and startup refuses. To run a second workspace,
use the [throwaway workspace](#a-second-throwaway-workspace) route below.

On Windows, run `<workspace>\start.bat`. The small workspace shim forwards to
`node <core>\ops\scripts\dodd.mjs start --ws <workspace>`. The shared entry point
resolves the workspace and core, preserves the existing startup checks, and:

1. starts nothing when this workspace's dashboard already runs, or when another program or
   another workspace has the port; each case has its own message. `dodd start --restart`
   stops the running dashboard first (unverified ownership refuses startup);
2. runs `pnpm install`, `ensure-native.mjs` and `next dev`, or, for a
   [release artifact](#a-release-artifact), `ensure-native.mjs` and `next start`.

For example, `node <core>/ops/scripts/dodd.mjs start --ws <workspace> --port
<free-port>` starts that workspace on a free loopback port. Use the same option
for `stop`, `open`, `update` and `doctor`; the updater carries it through restart. Workspace and
application shims forward it too (`start.bat --port <free-port>` on Windows,
`./start.sh --port <free-port>` on POSIX). Global `--ws`, `--core` and `--port`
options may also precede the command. A workspace has one stock launcher owner:
stop its existing instance before selecting another port. To run another
workspace alongside it, select a different port. Non-default starts use
`.next-port-<port>` for Next output unless `DODD_DIST_DIR` is explicitly set.
No port preference is saved in workspace config.

A start on another port also moves the [MCP server](#6-register-the-mcp-server): it
runs on the dashboard port plus 2 (`--port 48472` serves MCP on 48474), so a second
install never shares the first one's server on 38474. Keep two installs at least 3
ports apart (48472 and 48572, say), so neither's MCP port is the other's dashboard port.
`DODD_MCP_PORT` set in the shell that starts it wins when it is a port from 1024 to
65535 outside 38472–38475; on 38472–38475 that install runs no MCP server. With no
`DODD_MCP_PORT`, an install whose port plus 2 would leave that range or land on
38472–38475 (`--port 38473`, say) runs none either: the start plan and `dodd doctor` say
`none`. `dodd start` records which dashboard the port belongs to (`DODD_MCP_PORT_FOR`, also
38472 for the default install), so a start of install B from a shell or dashboard of
install A ignores A's MCP port. `DODD_MCP_PORT` takes a decimal port only.
`dodd doctor --port <n>` probes the same pair.

`dodd stop` (`node <core>/ops/scripts/dodd.mjs stop --ws <workspace> [--port <n>]`)
is the stop half of `start`: it stops this workspace's dashboard on the selected port,
with the same ownership checks, and leaves any other listener alone. It says when
nothing listens there, and names the port when this workspace's dashboard runs on
another one. In a staging copy it stops the staging dashboard (`staging.mjs stop`);
a pack launch adapter gets its own `stop`.

### In the background

`dodd start --background` (or `-d`) runs the dashboard without a terminal. It returns 0
once the dashboard answers as this workspace's, so you can close the window ("What it survives", below, has one exception). It works with
every launch strategy, a pack's launch adapter included, and shows no console window on
Windows. A start that fails, or that does not answer within ten minutes
(`--timeout <seconds>` changes that), returns non-zero with the last lines of its log and
leaves nothing running. `dodd stop` stops it like any other start.

| Command | What it does |
| --- | --- |
| `dodd start --background` | Starts it. 0: the dashboard answers, or already ran. 2: a port or another start is in the way. Anything else: it did not start. |
| `dodd logs` | The last 50 lines of the background log; `--lines <n>` for more, `-f` to follow it, across log files too. |
| `dodd logs --component <name>` | One component's log: `dashboard`, `mcp`, `scheduler`, or `pack-<id>` for a pack service. Only with the stock launcher, where the supervisor writes one log per role, for a foreground start as well. A launch adapter (remote access) and a staging copy have one log for everything. |
| `dodd status` | What runs now: each component with its state, pid, port and uptime, and one health line. `--json` for scripts. 0: the dashboard answers for this workspace. 3: it does not run, does not answer yet, or the port is in use and nothing answers there in time. 2: the status could not be read. A component that is down is listed and does not change the 0 (`healthy` is false in the JSON). |
| `dodd stop` | Stops the dashboard, what runs beside it and the background process. |

When `dodd stop` cannot make sure that the background process is off (its claim file cannot be
read, say), it says so, names the file and ends with an error.

`dodd status` works for a foreground start too. What it lists as running answers now; a record
left by a process that has ended never reads as running. For a background start it also says
how often it was restarted, that a restart is under way, why it stopped trying, or that the
process that would restart it is gone. For a launch adapter it adds the parts the
adapter reports itself ([configuration.md](configuration.md)); one that has no `status` verb
gets the dashboard, the MCP server and the scheduler.

The log is `<workspace>/.dodd/logs/dodd-YYYY-MM-DD.log`. A file ends at 5 MB (the next is
`dodd-YYYY-MM-DD.2.log`) and the newest 10 are kept; no other file is ever deleted. Tokens,
passwords and the values of secret-looking environment variables are masked before a line is
written. A dashboard started without `--background` prints in its own window instead.

#### After a crash

| Who restarts | What it restarts | Where |
| --- | --- | --- |
| The stock launcher's supervisor | The dashboard, the scheduler or the MCP server that ended while the launcher runs, up to five times each. | Every start with the stock launcher. |
| A launch adapter | Its own parts, by its own rules (a tunnel or a proxy, say). | A pack's launcher. |
| The background process | The whole launcher, stock or adapter, when it ended. | `dodd start --background` only. |
| Nobody | A foreground start (`start.bat`, `start.sh`, `dodd start`), and the background process itself. | |

The same is true on Windows, Linux and macOS: Dodd installs no service, scheduled task or login
item. Only one layer acts at a time, because the background process acts only after the
launcher has ended. It first ends what that launcher left running, only processes this start
brought up, then waits 2, 15 and 30 seconds before the first, second and third restart. After
the third it stays off; the log and `dodd status` say why. A run of ten minutes starts the count
again.

These are not crashes, and nothing is restarted: `dodd stop`, a stop signal or Ctrl+C, a stop
in good order (exit 0) and a start whose dashboard never answered. While an update, a restart or
a rollback is at work, the background process waits: it ends once that has taken the start over,
and goes on as above if that fails or its process is gone. Stopping a
background start by ending its processes by hand is a crash to it: use `dodd stop`. On Windows,
ending the background process itself also ends what it started, and nothing brings Dodd back.

**Update now**, a restart from the dashboard and `dodd update` start a dashboard that ran
in the background in the background again. A background start does not come back after a
reboot or a sign-out.

**What it survives.** The end of the command, of the terminal it was typed in, and a kill of the
process group or process tree it was started from. A script or program that runs the command and
reads its output gets control back when the command returns. **What it does not survive on
Windows:** a program that keeps everything it starts in one job object which ends its members
when it closes. Agent sessions and some CI and automation tools can work like that. The start
then returns 0, and Dodd ends together with the session. Start it from a terminal you opened
yourself instead, or, from such a program, let Windows start it outside the session
(PowerShell):

```powershell
Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
  CurrentDirectory = '<workspace>'
  CommandLine = 'cmd.exe /d /c node "<core>\ops\scripts\dodd.mjs" start --background --ws "<workspace>"'
}
```

This returns at once: `dodd logs` shows how the start went. It runs with your account's environment
and not the session's, a console window can show while Dodd starts, and some security
software blocks it.

The launcher attempts an exclusive private, transient ownership claim in
`.dodd/run/dashboard-owner.json` for both supervised and direct starts. A
competing start preserves a valid live claim. If OS identity metadata or claim
storage is unavailable, startup continues with a diagnostic; cooperative stop
still works, while fallback refuses without proof. The standalone updater passes
the workspace explicitly to stop. Fallback checks ownership again immediately
before stopping the tree and preserves the calling terminal. Old unreceipted
starts, stale/reused process identities, or a launcher
that has already died are refused: explicitly stop that application's original
terminal once, then restart. Do not manufacture a receipt. Pack launch adapters
such as a standalone remote-access pack retain their own stop behavior. See
[launcher ownership](launcher-stop-ownership.md) for the evidence and limits.

The window stays open after the dashboard stops or fails, so its last lines stay
readable. After `dodd update` restarts the dashboard, it runs in a minimised window
that closes when the dashboard stops, and its output (the launcher's checks,
`ensure-native`, the dashboard) goes to `.dodd/updates/<time>-restart-<n>.log` instead,
one file per attempt, which the update names when the start fails (the newest 10 are kept). A
dashboard that ran [in the background](#in-the-background) starts there again, without a
window, and `dodd logs` shows its output. When pnpm's Windows shim is broken (pnpm 11 or later installed by npm
with `ignore-scripts=true` never gets its native binary), the script runs pnpm's
Node entry point instead.

`<workspace>\open.bat` is the everyday shortcut: it opens the dashboard in the
browser, starting it first (in its own window) when it is not running. Point a
desktop shortcut at it. It never restarts a running dashboard; `dodd start --restart` does.
`node <core>/ops/scripts/dodd.mjs open --path <page>` opens one page, such as
`/review?kind=lesson` (`lessons.mjs approve <id>` opens the change of one lesson); the path takes
only letters, digits and `/ _ . = ? # -`, and in the query also `:` and one `&` between two
values (quote the path in your shell then). With `DODD_NO_BROWSER=1` it only prints
the URL: it opens no browser and starts no dashboard.
Standard `open` verifies an existing listener belongs to the selected workspace
before opening it. Unclaimed legacy listeners or unavailable identity evidence
require an explicit manual open of the known URL. Launch adapters retain their
own port and opener contracts; this option does not add remote-access or widget
custom-port support. Existing non-default built-in MCP/bridge gates remain.
The Windows shortcut keeps a visible dashboard console open after failure or
shutdown. The CLI updater receives a filtered environment without bridge
credentials; a restarted dashboard needs its configured secret source.

On macOS or Linux, run `<workspace>/start.sh`. It forwards to the same shared Node
entry point. Like the Windows script it starts nothing beside a running dashboard, and
`--restart` stops the owned one on the selected port (`stop-running.mjs`, which needs
`lsof`). It runs `pnpm install` and
`ensure-native.mjs`, then starts Next with an explicit loopback host and port.
`<workspace>/open.sh` opens the dashboard in the browser (`open` on a Mac), starting
it in the background first when it is not running; its output goes to
`<workspace>/.dodd/dashboard.log`. Without the launchers:

```bash
cd <core>
pnpm install && node ops/scripts/ensure-native.mjs
DODD_HOME=<workspace> pnpm --filter @dodd/control-plane dev
```

Open <http://localhost:38472> by default, or the selected stock port. The server
binds 127.0.0.1 only. The manual package command above still defaults to 38472.
With the manual command the scheduler runs inside the same process. The launchers (`start.bat`,
`start.sh`) run it as a separate supervised process: a dashboard crash or a supervisor
`restart web` leaves a running job alone, while stopping or restarting Dodd stops the
scheduler too and cancels a running job, which is recorded as interrupted and not run
again automatically. `DODD_SUPERVISOR=0` keeps the single process.

### A release artifact

A core folder with `dodd-release.json` at its root, and no `.git`, is a release artifact: the
release's files with its production `node_modules` and its built dashboard
(`.next`), made by `build-artifact.mjs` ([shipping.md](shipping.md), "Release
artifacts"). The same launchers start it differently:

- **no `pnpm install`**: its dependencies ship inside it, so the start needs neither
  pnpm nor git;
- `ensure-native.mjs` still runs: when this machine's Node has another ABI than the
  one the release was built with, it fetches the matching better-sqlite3 binary and
  records its digest in the install receipt's `repaired`, so the folder still
  verifies. Setup does the same right after the install, so `dodd doctor` and the jobs
  work before the first start (with `--no-start` too);
- **`next start`** serves the shipped build instead of `next dev`: no compile on the
  first request, and source edits in the folder change nothing. Every port serves
  the same `.next` (`DODD_DIST_DIR` is ignored there).

Before it takes that path the launcher checks, without hashing, that the manifest is
valid, that it was built for this platform, and that `.next/BUILD_ID` is the
release's build; otherwise it refuses to start and says to reinstall the release.
A `dodd-release.json` in a git checkout is a stray file: the checkout still installs
and runs from source, the launcher and doctor warn, and `.gitignore` lists it.
`dodd update` updates an artifact core to a newer verified artifact, and `dodd rollback`
goes back to the previous release ([shipping.md](shipping.md), "The update transaction");
`move-workspace.mjs --install` refuses to run pnpm in one.

`GET /api/health` reports `dist: "artifact"` for such a core and `"source"` for a
checkout, and doctor checks its files against the manifest instead of git
([maintenance.md](maintenance.md), "Checking an install"). [Install](#install) puts
such a core in place ([maintenance.md](maintenance.md#updating) covers updating it).

Leave the dashboard running: scheduled jobs fire only while it is up. Jobs missed
while it was down are caught up once on the next start, as described in
[jobs.md](jobs.md).

To start the dashboard without the scheduler, for UI work or a test workspace,
set `DODD_SCHEDULER=0` before starting.

## 6. Register the MCP server

By default Dodd runs a shared stateless Streamable HTTP MCP server alongside the
prod dashboard at `http://127.0.0.1:38474/mcp` (loopback-only; set
`DODD_MCP_HTTP=0` or `DODD_MCP_PORT=<port>` to disable or move it). An install
started with `dodd start --port <n>` runs its own on `<n>` + 2 ([§5](#5-start-the-dashboard)).
The registration below is per user, not per install: there is one `dodd` server entry for
all of your Claude Code (or Codex, or Antigravity) sessions. Running the sync with a second
install's port (`DODD_MCP_PORT=<n + 2> node <core>/ops/scripts/claude-sync.mjs --ws <its workspace>`)
moves **every** session of this OS user to that install's server, the first install's
included. To switch back, run the sync again without `DODD_MCP_PORT` (38474), with the
first install's core and workspace. In a
supervised start on 38472 the supervisor owns it as the `mcp` role; otherwise the
dashboard starts it. Register it
once at user level via `claude-sync.mjs` (which also sets up the Claude
statusline) or `claude mcp add`; do not add it to a repository's `.mcp.json`:

```bash
node <core>/ops/scripts/claude-sync.mjs --ws <workspace>
# or manually:
claude mcp add --scope user --transport http dodd http://127.0.0.1:38474/mcp/claude-code
```

If you prefer the legacy per-session stdio server (for example when the
dashboard is stopped), pass `--stdio`:

```bash
node <core>/ops/scripts/claude-sync.mjs --only mcp --stdio --ws <workspace>
# or manually:
claude mcp add --scope user dodd -e DODD_HOME=<workspace> -- node <core>/services/mcp/bin/dodd-mcp.mjs
```

A settings file of the harness that is there but can't be read, or is not a JSON object (an empty file,
a missing bracket), is left as it is: the sync names it, writes the others and exits 1. Repair the file
and run the sync again. The same holds for `codex-sync` and attach, and for a file that isn't UTF-8.
A `config.toml` in which something is left open (a string, a table header, a multi-line string or a list) is refused, named and left alone; with other faults your own lines all stay as they are and only Dodd's entries are added or changed.

The server refuses to start in three cases:

- `DODD_HOME` is unset;
- `<workspace>/content` does not exist;
- `DODD_HOME` points at the core checkout.

With HTTP mode, moving the core or workspace folder needs no change to Claude Code's registration because the endpoint URL stays `http://127.0.0.1:38474/mcp/claude-code`. If you opted into `--stdio`, rerun `claude-sync.mjs --only mcp --stdio --ws <workspace>` or remove and re-add the entry.

Check it in a new Claude Code session: `/mcp` should list `dodd` as connected.
`task_list` should return your tasks, or an empty list.

From 0.52 these sync scripts (and `dodd sync <host>`) run the agent-integration pack when
it is installed, and their built-in copy otherwise. The pack adds an uninstall and Dodd's Git
checks. See [agent-integration.md](agent-integration.md).

**Codex (optional).** If you also use Codex,
`node <core>/ops/scripts/codex-sync.mjs --ws <workspace>` registers the same
server in Codex's `config.toml` and generates the workspace `AGENTS.md`. Run it
with `--dry-run` first. See [codex.md](codex.md).

**Antigravity (optional).** If you also use Google Antigravity,
`node <core>/ops/scripts/agy-sync.mjs --ws <workspace>` installs the `dodd`
plugin (MCP server, hooks, skills, `dodd-admin` subagent and content rule) under
`~/.gemini/config/plugins/dodd/` and generates the workspace `AGENTS.md`. See
[antigravity.md](antigravity.md).

## 7. The plugin

The core plugin (the `dodd:*` skills and the `dodd:admin` agent) loads in a
Claude Code session that starts in the workspace folder, through the workspace's
`.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "dodd": { "source": { "source": "directory", "path": "<absolute core path>" } }
  },
  "enabledPlugins": { "dodd@dodd": true }
}
```

Check it in a Claude Code session started in the workspace: `/plugin` should list
`dodd` as enabled, and the `dodd:*` skills should be available.

Use the absolute directory of the installed core (the stable `dodd-core` link
for a versions install) as the marketplace. The cached command hooks load their
handlers from this registration. For each profile with an older cache, run
`claude plugin update dodd@dodd` at its installed scope and restart Claude Code.
Check that an approved always-on lesson appears in a new session. See
[Where the hooks run](lessons.md#where-the-hooks-run) for attachment outside the workspace.

The plugin also ships hooks that inject lessons from
`<workspace>/content/vault/lessons/` into sessions ([lessons.md](lessons.md)).
They do nothing until the workspace has lessons. To get them in sessions started
in other repositories too, enable the plugin at user scope and set `DODD_HOME`
for Claude Code in `~/.claude/settings.json`; [lessons.md](lessons.md), "Where
the hooks run", has the block.

**Every session, any folder (attach).** `claude-sync.mjs --only attach` does that
and more for a Claude config dir: a short everywhere text at the top of its
`CLAUDE.md` (where the workspace is, how to reach Dodd and log a session) with an
import of the workspace's optional `CLAUDE.attach.md`, the workspace's plugins,
marketplaces and environment merged into its `settings.json`, and links to the
workspace's skills. The full workspace rules still load only in the workspace.
`--dry-run` first; `--claude-config-dir <dir>` attaches a separate profile
(default `CLAUDE_CONFIG_DIR`, else `~/.claude`); `--detach` removes it. Codex has
the same piece (`codex-sync.mjs --only attach --codex-home <dir>`). See
[attach.md](attach.md).

If the workspace `CLAUDE.md` imports `<core>/CLAUDE.core.md` with a relative `@`
line, Claude Code treats it as an external import and loads it only after a
one-time approval. Start `claude` interactively in the workspace once, accept the
prompt, and check with `/memory` that the imported files are listed. Until then
the session-start hook prints a warning.

**For Claude Code quota telemetry (model advisor):** configure the statusline
writer. When interactive terminal Claude Code provides 5-hour or 7-day usage
data, Dodd saves it to `state/rate-limits.json` under `CLAUDE_CONFIG_DIR`
(default `~/.claude`).

```bash
node <core>/ops/scripts/claude-sync.mjs --ws <workspace>
```

It prints the diffs for `~/.claude/settings.json` (`statusLine`, wrapping any
existing statusline with `--wrap`) and `~/.claude.json` (`mcpServers.dodd`,
pointing at the shared Streamable HTTP endpoint unless `--stdio` is passed) and
asks before writing (`--yes` applies directly, `--dry-run` only prints,
`--only statusline|mcp|attach` updates one, `--claude-config-dir <dir>` picks the
config dir, and `--undo` restores the previous entry). Doctor reports the configured writer
and observed quota data separately. If the writer is configured but no quota
data appears, complete a turn in interactive terminal Claude Code on a plan
that provides usage percentages. Desktop Code may leave the file empty. Its
usage ring displays shared plan usage for manual viewing. Dodd reads the
documented [statusline JSON input](https://code.claude.com/docs/en/statusline#available-data)
from the terminal writer. The [Desktop usage ring](https://code.claude.com/docs/en/desktop#check-usage)
has no documented machine-readable interface in the Desktop guide.

With no existing statusline to wrap, the writer prints one short line: model,
folder, context used, then each limit window with the time left until it resets:

```text
Opus 5.5 ~/work ctx:20% 5h:42% (1h 20m) 7d:63% (3d 4h)
```

A window without a usable reset time shows the percentage alone. A window whose
reset time has passed is left out until Claude Code sends new figures, and so is
a window it does not send. The time left is computed each time Claude Code runs
the script, so it can lag while a session is idle.

## 8. Optional: local external MCP bridge

The prod dashboard can supervise one loopback-only bridge to an external Streamable HTTP MCP server. It is disabled by default and staging never launches it. Supply these values through the dashboard's process environment:

```text
DODD_MCP_BRIDGE=1
DODD_MCP_BRIDGE_URL=https://mcp.example.test/api/mcp
DODD_MCP_BRIDGE_TOKEN=<local random token>
DODD_MCP_BRIDGE_HEADERS={"Authorization":"Bearer <upstream scoped key>","CF-Access-Client-Id":"<service token client id>","CF-Access-Client-Secret":"<service token client secret>"}
```

Use the upstream's actual authentication header names; service-auth headers are optional. Keep these values in an ignored, access-controlled local secret source or a runtime secret provider. The bridge consumes environment values only: it does not unlock a vault or load workspace `.env` automatically. Restart the dashboard after changing them; no client configuration is installed automatically.

Native MCP clients connect by Streamable HTTP to `http://127.0.0.1:38475/mcp` with `Authorization: Bearer <local random token>`. For clients supporting environment-backed bearer tokens, reference `DODD_MCP_BRIDGE_TOKEN` in their user-level configuration and supply it to that client's environment. During startup the dashboard takes the bridge credentials out of its environment and passes them only to its bridge child. The default Dodd tools on `38474` are separate. An authenticated `GET /health` checks the listener and parent, not upstream credentials. `node <core>/services/mcp/bin/mcp-bridge.mjs` is the standalone entry point using the same environment.

The listener binds only `127.0.0.1`, rejects browser Origins and non-loopback Host headers, accepts MCP `POST`, `GET` and `DELETE`, and forwards session, protocol-version and resume headers. Configured upstream auth replaces local auth; cookies and arbitrary client headers are dropped. Upstream redirects fail closed, request bodies are limited to 1 MiB, and streams close after five minutes (clients may reconnect using `Last-Event-ID`). The dashboard restarts a crashed child with bounded backoff and stops it on exit; the child also watches its parent. A busy port causes a startup failure, never adoption of an unrelated listener. Remote agents connect to the external HTTPS endpoint using their own credentials.

Supply the bridge credentials from your secret source on each new dashboard launch, including after a dashboard update. The dashboard keeps the credentials in memory for automatic restarts of its bridge child.

For an opt-in status-only check of MCP initialization through the local bridge,
run `node <core>/ops/scripts/mcp-status.mjs` with `DODD_MCP_BRIDGE_TOKEN` in
the environment. To test a specific tool, add `--tool <name>` and optionally
`--args-file <json-file>` containing its argument object. **The chosen tool is
actually called and may have side effects**; choose a read-only tool and supply
arguments only when appropriate. The command prints status categories, not the
response, exception, headers or credentials. It does not validate the meaning of
a successful tool response. Supply secrets from a protected local source, never
as command arguments.

## 9. Optional: secrets in `.env`

Copy `<core>/.env.example` to `<workspace>/.env` and fill in only what you use.

The installed Jira, Slack and Calendar packs read their keys from `.env`.
The optional notifications pack reads its keys from the same file. Variables for the dashboard
itself, such as `DODD_SCHEDULER` or `DODD_PERF`, must be set in the shell or
in `start.bat`. [configuration.md](configuration.md) says which process reads
each variable.

## 10. Turn jobs on

The scheduler runs while the dashboard process is running. With the workspace template
and no extra packs or job overrides, these built-in Node jobs are enabled:
`lessons-intake`,
`maintenance-review`, `proposals-intake`, and `release-check`.
Check the effective settings for your workspace in System > Jobs or run
`pnpm --filter @dodd/jobs jobs list` from the core with `DODD_HOME` set to the
workspace path.

Change a setting in `dodd.config.yaml` (`jobs.<name>.enabled`) or in System > Jobs.
Claude jobs are opt-in. Before you switch one on:

1. Map its capabilities.
2. Set its module config.
3. Try it with **Run now**.

Claude jobs spend tokens. See [jobs.md](jobs.md) for the catch-up behaviour when a
job is switched on.

## Updating the core

```bash
dodd update           # the newest release of the core and packs; restarts the dashboard
dodd rollback --yes   # back to what you had before the last update
```

Without `--yes`, `dodd rollback` only shows what it would move back.

`dodd update` works for an installed release and for a clone. `dodd rollback` needs
the versions layout, which every installed release has and a clone gets with
`versions.mjs adopt`. [maintenance.md](maintenance.md#updating) explains both, what to
do on a machine without access to GitHub, and how a clone moves to installed releases.

## Moving a workspace

Move it, the core or a pack with `ops/scripts/move-workspace.mjs`
([maintenance.md](maintenance.md), "Moving folders"). It moves the folders and
updates what names them: `start.bat`, the `CLAUDE.md` imports, `moduleRoots`, the
MCP registration and the Claude Code, desktop app and Codex session records.
Moved by hand, sessions from the old location lose their folder, and the
workspace's relative paths break when its position relative to `<core>` changes.

## A second, throwaway workspace

To test the core without touching your real workspace:

1. Copy the template to a new folder.
2. Check it has `content/` (the template ships it).
3. Start the dashboard with both variables set:

   ```bash
   DODD_HOME=<test workspace> DODD_SCHEDULER=0 pnpm --filter @dodd/control-plane dev
   ```

For a second workspace alongside a running dashboard, select a different free
port through the stock launcher (`DODD_SCHEDULER=0` keeps jobs off):

```bash
DODD_SCHEDULER=0 node <core>/ops/scripts/dodd.mjs start --ws <test-workspace> --port <free-port>
```

For manual Next development, choose a separate build folder yourself:

```bash
DODD_HOME=<test workspace> DODD_SCHEDULER=0 DODD_DIST_DIR=.next-ui pnpm --filter @dodd/control-plane exec next dev -H 127.0.0.1 -p <free port>
```
