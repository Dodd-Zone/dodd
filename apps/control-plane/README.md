# Dodd control plane

The Dodd dashboard, a Next.js 15 (App Router) app on <http://localhost:38472>.
The scheduler can run inside it; stock launchers supervise a separate scheduler
role by default. Pages, shortcuts and the HTTP API
are documented in [../../docs/dashboard.md](../../docs/dashboard.md). How it fits
with the rest of Dodd is in [../../docs/architecture.md](../../docs/architecture.md).

## Run

Normally the workspace's `start.bat` starts it, with `DODD_HOME` set to the
workspace. `start.bat` in this folder:

1. reruns itself under `cmd /k`, so the window stays open when the dashboard
   stops (`DODD_CONSOLE=1` skips this, for a window that is already `cmd /k`);
2. delegates to the shared CLI, which starts nothing when this workspace's dashboard
   already runs or when something else has the selected port. With `--restart`, its
   `stop-running.ps1` stops the owned dashboard first and refuses when the listener
   belongs to something else;
3. from the repo root, runs `ops/scripts/start-dashboard.mjs`, which captures
   bridge credentials, filters them from `pnpm install` and
   `ensure-native.mjs`, then restores them only for the dashboard;
4. starts supervised Next, or direct `pnpm exec next dev -H 127.0.0.1 -p <port>`.

It uses pnpm's Node entry point when the `pnpm` shim fails, which happens when
npm installed pnpm with `ignore-scripts=true`. The same launcher is used by
`start.sh`, so helper and dashboard credential handling is equivalent across
Windows, macOS and Linux.

`open.bat` in this folder opens the dashboard in the browser, starting it first
when its selected port is free; the workspace's `open.bat` uses the same CLI.

Stock `start`, `open` and `update` accept `--port <number>`, overriding
`DODD_DASHBOARD_PORT` and then the default 38472. They pass the same selected
port through ownership, Next, supervision and restart. `PORT` is set consistently
for instrumentation. Non-default output uses `.next-port-<port>` unless explicitly
overridden. See [Start the dashboard](../../docs/setup.md#5-start-the-dashboard).
Raw package scripts still use 38472. For manual UI work:

```bash
DODD_DIST_DIR=.next-ui DODD_SCHEDULER=0 pnpm exec next dev -H 127.0.0.1 -p 38473
```

Production mode: run `pnpm build`, then `pnpm start`, with `DODD_HOME` set.

## Scheduler

`instrumentation.ts` boots `startScheduler()` from `@dodd/jobs` when the server
starts, without waiting for it, once it holds the workspace's scheduler lease
(`@dodd/core-lib/embedded-scheduler`):

- it is skipped when `DODD_SCHEDULER=0`;
- with another live owner of the lease it waits on standby and takes over when that
  owner exits; without built-in `node:sqlite` it does not dispatch;
- if it fails, the dashboard keeps serving and System > Jobs shows the scheduler as off;
- it discovers job definitions once at boot, so a new definition needs a restart;
- schedule overrides, pause and the enable switches in `dodd.config.yaml` apply
  while it runs.

See [../../docs/jobs.md](../../docs/jobs.md).

## Code map

| Path | What |
| --- | --- |
| `app/` | Pages (`page.tsx`) and API routes (`app/api/**/route.ts`, thin transport). |
| `lib/data/` | Server-side loaders: needs-you rules (`attention.ts`), inbound feed, sessions, contributions, document cache. |
| `lib/` | Scanning, links and rendering (`links.ts`, `marked-safe.ts`), content model, capture, jobs bridge, config, perf timing. |
| `components/` | UI by page (`tasks/`, `library/`, `inbound/`, `sessions/`, `pulse/`), shell and primitives. |
| `middleware.ts` | Local-only guard for API writes. |
| `views.yaml` | Library views. |
| `scripts/claude-sessions.cjs` | Reads Claude Code transcripts for the Sessions page. |
| `scripts/codex-sessions.cjs` | Reads Codex transcripts for the Sessions page (same flags and output). |
| `scripts/agy-sessions.cjs` | Reads Antigravity transcripts (list, search and detail). |
| `scripts/sessions-said.cjs` | Which words of a transcript a person typed or the agent said. |
| `scripts/sessions-calls.cjs` | What the readers of Codex and Antigravity share: tool calls, and how they answer. |
| `scripts/sessions-shared.cjs` | What the session readers share: flags, search, secret masking, the timeline cap. |
| `scripts/dump-content-model.ts` | Writes the built-in content model as a starting `content.yaml`. |

The `@dodd/*` packages are compiled from TypeScript source
(`transpilePackages`). better-sqlite3 stays external (`serverExternalPackages`).
