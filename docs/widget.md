# The health widget and the Dodd band

Dodd's health and the state of the Claude session you are in, at a glance. There are two
parts, and they share nothing but the dashboard they read.

| Part | Where it lives | What it is |
| --- | --- | --- |
| The health widget | `<widget-pack>/modules/health-widget/` | A small always-on-top Windows widget. The dashboard starts it when it boots. Not part of Claude. |
| The Dodd band | `plugins/dodd/hooks/band.tsx` | A mod of the `dodd` plugin: a row above the Claude prompt with whether this session is documented in Dodd, and three buttons. |

The widget is Windows only (PowerShell 5.1 and WinForms, drawn by hand). The band works
wherever Claude Code loads mods.

## The widget

What the widget shows and does (the bar, the "Needs you" card and the page each row opens,
Quick capture, muting, its states) is described in the widget pack's own
[README](https://github.com/Dodd-Zone/dodd-pack-widget/blob/main/README.md), next to its code.
This page keeps only what the core does for it: starting and stopping it with the dashboard,
and the addresses and files it shares with the workspace.

### Starting and stopping

With the widget pack installed, the dashboard starts the widget on Windows (`apps/control-plane/lib/dashboard-startup.ts`,
called from `instrumentation.ts` before the scheduler gate). It is skipped off Windows and
when `DODD_WIDGET=0`. The hook receives the workspace and the port the dashboard listens on,
and the pack starts the widget only if it can bind to exactly that workspace and port
(`-Workspace`, `-ApiUrl`, and `-OpenUrl` at a port other than 38472). A port or workspace it
cannot bind is skipped with a line in the dashboard log. Before the widget pack release that
carries this, the pack starts the widget only at 38472. **A staging copy on its own port now gets a
widget too** (it used to be skipped because it is not on 38472); set `DODD_WIDGET=0` in the staging
launcher's environment to opt out. The widget runs detached. A deliberate stop of the dashboard
(`stop-running`, Ctrl+C or another stop signal to the launcher, the supervisor's `stop`) also runs the pack's
`stop.ps1` for the workspace, so no widget is left watching a dead port. `stop-running` does so only when it
freed a port that was serving (a port nothing listened on is a no-op), and leaves it when the workspace's stock
dashboard still listens on another port. `stop.ps1` is per workspace, not per port, so stopping the stock
launcher also stops the widget of a non-stock dashboard of the same workspace on another port (another
launcher, `next dev`); that is rare, and starting that dashboard again brings its widget back. After a crash
the widget keeps running and shows "down".
A second start of the same workspace and address does nothing because the widget
holds a single-instance mutex for them. Two workspaces on two ports each get their own widget; when a
workspace's dashboard moves to another port, its widget bound to the old port is replaced.
The dashboard passes its own node (`-Node`), which the widget runs `ops/scripts/update-status.mjs`
with, for the last update's outcome and the installed core and pack versions.

By hand, in `<widget-pack>/modules/health-widget/`: `start.cmd [workspace folder]`, `restart.cmd`, `stop.ps1`. The
workspace defaults to `DODD_HOME`, and node is found on PATH. To keep it off, set `DODD_WIDGET=0` in the shell or
`start.bat` that launches the dashboard (like `DODD_SCHEDULER=0`), and stop a running copy
with `stop.ps1` or Exit on the right-click menu.

### Addresses

The widget reads the dashboard at `-ApiUrl`, else `DODD_DASHBOARD_URL` (what the MCP server
reads), else `http://127.0.0.1:38472`. Its page links open on the workspace's own address,
found in this order:

1. `-OpenUrl`, if given.
2. `DASHBOARD_PUBLIC_URL`, from the environment, else from the workspace's `.env` (only that
   line is read).
3. The `DODD_URL` environment variable.
4. The `set DODD_URL=<url>` line in the workspace's `open.bat` (with or without a leading
   `if not defined DODD_URL`; `REM` lines are ignored).
5. The API address.

Set `DASHBOARD_PUBLIC_URL` once per workspace: `http://dash.dodd` for a local name
([setup.md](setup.md)), the public address for a domain behind a remote-access pack.

### Machine state and `-Probe`

The saved position (`position.json`), muted jobs (`settings.json`), and error log (`widget.log`) are kept in
`<workspace>/.dodd/widget/`. `dodd-health.ps1 -Probe` prints one snapshot as text (what the
widget would show, each row's page, and the address it would open with its source) without
opening the window; `<widget-pack>/modules/health-widget/selftest.mjs` drives it against a stub dashboard.

## The band

A row above the Claude prompt: `Dodd  ● documented` (green), `● not documented` (amber) or
`● unknown` (grey) on the left, and **Summary**, **Handoff** and **Status** on the right.

- **The indicator** asks the dashboard for this session's row
  (`GET /api/sessions?since=1d&limit=300&all=1&id=<session>`) at session start and then every 5
  minutes. Every open session runs its own band, so the interval is long and the answer holds one
  row, not the whole list; `id=` only filters the cached list, so all sessions share one read of
  the transcripts. A second `session.start` in the same environment cancels the old interval
  before starting a new one. `all=1` matters: the dashboard's default list hides
  sessions whose first prompt is shorter than 30 characters or missing (its junk filter), so a
  real session started with a short question would read `unknown`. "Documented" means the
  dashboard lists the session as tracked: a session summary carries its id. It does not say the
  summary is up to date; Status does. `unknown` also covers the dashboard being down and a
  session the list does not show yet. The dashboard caches the list for 30 seconds; after
  Summary the band checks again about 35 seconds later, and a summary written any other way shows
  within about 5 minutes. The band reads the dashboard at port
  38472, the port `package.json` fixes it at.
- **Summary** runs `dodd:session-summary` as a command (`$.command.run`), as if its slash
  command were typed. That skill writes the session's three files and, as its last step,
  commits and pushes them to `main`, so pressing Summary pushes a commit. About 35 seconds
  later the indicator checks again.
- **Handoff** runs `dodd:handoff` the same way.
- **Status** runs `dodd:status` with the band's state as its argument: what is done, what is in
  progress, the open action items split into the agent's and the user's, and whether the
  session is documented in Dodd and up to date. It reports only.

If a command cannot be run, the button falls back to one plain sentence asking for the skill.
A prompt starting with `/` is not an option: the host refuses `$.prompt.submit` for it. A
prompt a plugin submits is always followed in the chat by a line Claude Code adds itself; the
buttons use commands so the chat shows no such text.

What a mod cannot do: the band's own background and outline and the three buttons are drawn by
the desktop app and cannot be recolored; a Button has no tooltip setting; nothing can float
over the chat. The name and the state are the only parts a mod can color.

The band's state is keyed to the plugin (`plugins/dodd/types/index.d.ts`, `dodd`). The
standalone `dodd-dash-mode` plugin from before core 0.19.0 draws the same band: if it is still
installed there are two, and `doctor.mjs` warns (`claude plugin uninstall
dodd-dash-mode@dodd-mods`).

## Checks

`node <widget-pack>/modules/health-widget/selftest.mjs` (Windows; skips elsewhere),
`pnpm --filter @dodd/control-plane selftest` (the launch decision), and for the band
`claude plugin validate plugins/dodd` and `claude plugin test plugins/dodd` (they need the
`claude` CLI, so they are not in CI). [maintenance.md](maintenance.md).
