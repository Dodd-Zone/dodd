# Stock launcher selected port — v0.51 D4

> **Historical.** The plan and evidence of one change (v0.51), as recorded then. Its test plan is not
> a current checklist, and later releases changed some of this. For how it works now, see
> [setup.md](setup.md#5-start-the-dashboard).

## Pre-work support declaration — 2026-12-11

Core `Dodd-Zone/dodd` owns this slice. Work starts at fetched stage
`830ce469092d91db518ef96502cee484c1fe05e4` on
`feat/v051-stock-launch-port` in the existing assigned worktree; the merged
ownership branch remains at `fc7528d2895029d65cb22d9cfe766c275cf5bb0a`.
Publication owner: implementing agent under coordinator authorization, PR into
`stage`. No release, installation or shared runtime change is authorized.

Resume, 2026-12-12: preserved the interrupted edits via a named stash, advanced
the same branch to fetched stage `f66c6ecd36da2ee35a6b0da58c06792cda3d57a5`,
then restored the edits without conflicts.

Requested effect: a standard `dodd start/open/update --port <number>` selects one
port for stop, launch, URL, ownership, supervision, direct Next fallback and
updater restart. Without an option, standard launch uses
`DODD_DASHBOARD_PORT`, then 38472. No persisted workspace port setting or migration
is introduced. Known Windows/POSIX shims forward arguments/environment. Adapter
ports retain their explicit existing contracts. Staging, remote-access pack lifecycle and
widget pack behavior are outside this slice. Existing non-default extension/MCP
gates remain in place. Non-default Next dev output gets a per-port directory
and a private generated-project mirror, unless `DODD_DIST_DIR` is explicitly
supplied.
The mirror keeps Next generated config, `next-env.d.ts` and route types out of tracked/shared files; the 38472 project path remains unchanged.

Declared support: Claude Code, Codex and Antigravity on Windows, macOS and Linux
including WSL share the core CLI/runtime. Windows retains its console transport;
POSIX retains shell shims. macOS is unverified under existing owner direction.
Native harness UI sessions and pack-specific custom-port behavior are unverified;
use the pack's documented entry point for its existing supported ports. Missing
identity metadata still permits startup without a fallback claim; unproven
fallback stop refuses. A workspace has one stock launcher owner; selecting a
different port must not steal a still-live claim.

Planned evidence: durable owned fixture processes and disposable workspaces on
ephemeral ports only; two workspaces/ports coexist; CLI and supported shims;
default/invalid/duplicate options and options before the command; URL and cold
open; normal supervisor and direct fallback plans; graceful and unavailable-control
restart; explicit workspace/port through a copied standalone updater with harmless
upgrade and restart fixtures; foreign listener and stale ownership refusal;
existing ownership, startup, adapter/target preflight and pipeline suites;
Windows and WSL runs, typecheck, required package suites, changelog and private
denylist leak scans. Never exercise the production port or stop unknown processes.

## Contract and limits

### Review revision pre-work — 2026-12-12

PR #296 revision begins at `83b32fbe2a09542f1fda00950d7223622e61a2fc`;
fetched stage remains `f66c6ecd36da2ee35a6b0da58c06792cda3d57a5`.
Core owns three corrections: refuse an update whose selected workspace has a
live launcher claim on another port before any service stop or upgrade; retain
marker-driven staging restart without stock port argv; isolate selected-port
Next setup files from the shared editor configuration and declarations.
The declared harness/OS support above applies unchanged. Windows and WSL are
available for disposable fixture runs; macOS and native harness UIs remain
unverified. Adapter, remote-access pack, widget and upgrade target preflight contracts
remain in their existing layers.

Planned checks: fail-before/pass-after update regression with live listener and
receipt preservation, actual generated staging shim restart dispatch, real
installed Next setup and route-type validation for two ephemeral selected ports,
supervised/direct startup and restart, ownership and foreign-listener negative
controls, Windows/WSL relevant suites, recursive typecheck and leak/whitespace
checks. Only owned disposable processes are used; reserved ports and live
installations are excluded.

Port options accept one decimal integer from 1 to 65535; missing, invalid or
duplicate values refuse before launch. The CLI reports the selected port in
`--plan --json`. Standard options may precede the command. Selection is shared
by stop, launcher receipt, supervisor role/probe, explicit direct Next command,
opener URL and updater restart argv/environment. Application shims delegate to
the same CLI as workspace shims. No new workspace config key is required.

An active workspace receipt remains held even if another start selects a
different port. Standard open requires current ownership before opening a live
listener. Missing identity metadata retains startup availability under the
existing ownership contract; open/fallback without proof refuses and the known
URL can be opened manually. A refused updater stop does not authorize restart.
Upgrade plan and adapter target preflight remain before shutdown. Windows WMI
still blocks an update when another workspace holds the shared core; stop that
instance before updating. POSIX keeps its existing holder policy.

## Observed evidence — 2026-12-12

The PR identifies the exact source/test commit. These are disposable source-copy
fixtures driven from Codex, with owned processes on OS-selected ephemeral ports.
The default 38472 was inspected only through parsing/plans, never probed or used.

| Environment | Evidence | Result |
| --- | --- | --- |
| Windows 11 Pro x64, Node 26.15.0 | Stock CLI, real Windows/POSIX-format argv selection, workspace and application batch shims, real CIM identity and WMI preflight, real supervisor and owned HTTP stand-in for Next | 91/91 stock lifecycle checks passed |
| Ubuntu Linux x64 under WSL2, checksum-verified Node 24.11.1 | Same stock CLI/shims/runtime paths through Bash, real `/proc` identity and supervisor, owned HTTP stand-in for Next | 89/89 stock lifecycle checks passed |
| Windows compatibility | Shared CLI/adapter and native encoded-console transport suite; pipeline including target-core adapter preflight; service supervisor; supervised startup; bridge startup and extension credential isolation | Passed; pipeline 196/196, supervisor 75/75, supervised startup 72/72 |
| Windows required checks | Recursive typecheck, run-state/claude-runner/jobs/tasks/MCP/lessons suites, whitespace and private-denylist leak scan including untracked files | Passed |
| Ownership regression on Windows and WSL | Existing launcher ownership suite with actual selected-port argv; existing stop suite with stale/reused identity and TERM escalation cases | Ownership 47/47 on each; stop 44/44 Windows, 46/46 WSL |

The revision fixtures verify two workspaces/ports, explicit and environment
selection, defaults and invalid input, graceful/fallback restart, actual stock
updater restart and standalone restart-only, warm/cold open, port-bound receipts,
per-port Next output, foreign-listener refusal and Windows shared-core blockers.
Preparation and Next execution are stand-ins; desktop/browser side effects are
suppressed. Windows cold open decodes the real console payload and runs it via
hidden Node; the separate existing test exercises the actual encoded transport.
An initial hidden PowerShell stand-in did not reach the copied launcher, so that
test-only broker was replaced; production console transport was unchanged.
The older WSL stop suite had a fixture-listener readiness timeout with empty
child output when loaded from the mounted Windows checkout. An unchanged
source-only copy on native WSL temporary storage passed 46/46 at the existing
deadline. No test deadline was raised; mounted-filesystem startup variance
remains an unverified cause. The new selected-port lifecycle itself passed on WSL.

Real Next 15.5.19 setup/typegen/dev validation passed on two disposable Windows ports; the WSL Next run was not comparable because the mounted checkout lacked Linux SWC/Corepack setup. No visible desktop console, native Claude Code/Antigravity UI,
standalone Linux host, macOS, a remote-access pack or widget pack integration was verified.
macOS remains unverified under owner direction. No release, installation or
owner acceptance is implied by these checks.
