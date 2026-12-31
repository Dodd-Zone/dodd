# The widget and the band

Two ways to see Dodd's state without opening the dashboard. They share nothing but the dashboard they read.

## The widget

A small bar on Windows, always on top, from the [Health Widget pack](https://github.com/Dodd-Zone/dodd-pack-widget/blob/main/README.md); what it shows is described there. This page has what
the core does for it.

- **Start:** the dashboard starts it, for its own workspace and port. `DODD_WIDGET=0` in the environment of the dashboard keeps it off (do that for a staging copy).
- **Stop:** a deliberate stop of the dashboard stops it. After a crash it stays and shows "down". It stops per workspace, not per port.
- **By hand,** in `<pack>/modules/health-widget/`: `start.cmd [workspace]`, `restart.cmd [workspace]`, `stop.ps1`, and `dodd-health.ps1 -Probe`, which prints as text what it would show.
  In pack versions after 0.4.8, `stop.ps1` needs `-Workspace <path>` (or `DODD_HOME`) for the widget of one workspace, or `-All` for every widget, and `restart.cmd` needs the workspace
  as its argument (or `DODD_HOME`).
- **Address it reads:** `DODD_DASHBOARD_URL`, else `http://127.0.0.1:38472`.
- **Address its links open:** `DASHBOARD_PUBLIC_URL` (environment, else the workspace's `.env`), else the older `DODD_URL` (environment, else `open.bat`), else the address it reads.
- **Its files:** `<workspace>/.dodd/widget/` (position, muted jobs, log).

## The band

A row above the Claude Code prompt, part of the `dodd` plugin (`plugins/dodd/hooks/band.tsx`): `documented`, `not documented` or `unknown`, and three buttons.

- **Documented** means that a session summary carries this session's id. It does not mean the summary is up to date; **Status** tells you that. **Unknown** also means that the dashboard is down, or
  doesn't list the session yet. It looks every 5 minutes, and about 35 seconds after **Summary**, at the port in `DODD_DASHBOARD_PORT`, else 38472. A `--port` given to `dodd start`
  isn't saved, so the band doesn't know it: set `DODD_DASHBOARD_PORT` where you start Claude Code too.
- **Summary**, **Handoff** and **Status** run `dodd:session-summary`, `dodd:handoff` and `dodd:status`. Summary commits in the workspace, and pushes nothing. Status only reports.

**For who changes it:** the list request needs `all=1`, or a session with a short first prompt is hidden and reads `unknown`. The buttons run commands (`$.command.run`), because the host refuses a
prompt that starts with `/`. Colours of the band's background and buttons belong to the app. Check with `claude plugin validate plugins/dodd` and `claude plugin test plugins/dodd`; CI has no
`claude` CLI, so it runs neither.
