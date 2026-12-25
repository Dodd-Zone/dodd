# Launcher stop ownership (v0.51 D4 first slice)

> **Historical.** The plan and evidence of one change (v0.51), as recorded then. Its test plan is not
> a current checklist, and later releases changed some of this. For how it works now, see
> [setup.md](setup.md#5-start-the-dashboard).

## Pre-work declaration — 2026-12-11

Core owns the stock launcher and fallback stop in `Dodd-Zone/dodd`. Publication
targets a feature branch based on freshly fetched `origin/stage`, with a PR into
`stage`. The publication owner is the implementing agent under the coordinator's
authorization. No release, deployment or workspace migration is part of this fix.

The requested effect is that stock restart stops only a dashboard tree positively
owned by the selected workspace and port, with current OS process identity checked
again at the stop action. The cooperative supervisor remains the first path.
A standalone remote-access launch strategy (in a pack) keeps its own lifecycle contract.
Custom ports, widget behavior and updater checks are outside this slice.

Declared support is the same for Claude Code, Codex and Antigravity on Windows,
macOS and Linux/WSL: these harnesses invoke the same launcher scripts. Windows
uses CIM process creation identity; Linux uses boot identity and process start
ticks; macOS uses OS process start time. Missing ownership or unavailable OS
evidence refuses fallback stop with exit 2. Older unreceipted processes require
an explicit manual stop once. This is trusted local lifecycle evidence, not an
authorization boundary against a local actor who can rewrite workspace state.

Planned checks: disposable workspaces and owned synthetic listeners on ephemeral
ports; normal supervisor stop; unavailable control endpoint fallback; direct
launcher fallback; generic and Next-like foreign listeners; missing, malformed,
wrong-workspace, wrong-port, stale and reused identity receipts; last-action
identity change; preservation of unrelated processes and caller ancestors;
existing supervisor, startup and cross-platform rules; typecheck and leak scan.
Run native Windows and Linux under WSL where available. macOS remains unverified
under the owner's existing direction; native harness UI sessions are unverified.
Never use the production port or stop an unknown process during these checks.

## Runtime contract and limits

Review-fix pre-work declaration (2026-12-11): retain the support scope above.
Forward the updater coordinator's resolved workspace to both stock stop calls
without changing update chronology. Serialize receipt registration using the
existing portable exclusive-create/takeover lock mechanism and OS creation
identity, preserving a valid live claimant. Missing/failed identity collection
must leave direct and supervised startup available without a fallback claim.
Planned delta evidence: actual startup entry points with disposable preparation
and ephemeral roles, concurrent successful/failed contenders and cleanup,
stale/invalid/unknown identities, updater argument transport without inherited
workspace environment, Windows/WSL refusal controls, typecheck and leak scan.

`start-dashboard.mjs` attempts an exclusive private claim on
`.dodd/run/dashboard-owner.json` after preparation and before either supervised
or direct runtime starts. The existing lock helper publishes one complete record
by exclusive create and serializes stale takeover. A valid live claimant keeps
the receipt even while a competing start prepares or fails. Losing registration
returns a no-op cleanup; the winner removes only its own nonce on completion.
The record binds canonical workspace, fixed stock port, launcher pid and OS
creation identity. A missing snapshot entry for an existing live claimant does
not permit takeover. Only an observed different creation identity, confirmed
process absence, or an invalid record permits recovery; a fresh unreadable
record is held under the lock helper's publication grace period. Recovered
records go to the helper's transient `run/old/` tombstones.

If identity metadata or receipt storage is unavailable, startup prints a fallback
diagnostic and continues into the direct or supervised runtime without making a
claim. Cooperative supervisor stop remains available. Unclaimed fallback stop
refuses. The standalone updater coordinator forwards its resolved workspace to
both stock stop entry points; it does not require an inherited workspace
environment. No migration or hand-written receipt is needed.

The stock Windows PowerShell stop entry delegates to the shared Node stop.
Fallback requires every current listener to descend from the recorded, still
live launcher. Parent creation order rejects reused ancestry. The invoking
process and its ancestors cannot be stop roots. The receipt, listener identities
and launcher identity are checked again immediately before tree termination.
POSIX signals only captured identities, rechecking each creation identity before
TERM or KILL; Windows uses `taskkill /T /F` on the verified launcher root. No
command-name match authorizes a stop, including the old `--match` argument.

A dead launcher is not authority to stop a surviving child. Missing/unreadable
OS evidence or a stale receipt refuses with exit 2; explicitly stop the original
application and retry. A still-held port after stopping returns 3. A free port
returns 0. Pack services retain their existing best-effort stop after success.

OS enumeration plus termination is not an atomic process handle operation.
The final recheck narrows that race; it does not claim protection against a
hostile local process or deliberate workspace-state forgery. macOS start-time
evidence from `ps lstart` has second precision and is not yet backed by a native
reuse fixture. Windows creation identity and Linux boot/start ticks are exercised
with real fixture processes; deterministic fixtures simulate identity reuse,
since forcing OS PID reuse would risk unrelated processes.

## Observed evidence — 2026-12-11

The PR records the exact commit for this source/test tree. All runtime cases used
disposable workspaces and owned synthetic listeners on OS-selected ports outside
the reserved range. No shared staging runtime was changed.

| Environment | Evidence | Result |
| --- | --- | --- |
| Codex host, Windows 11 Pro x64, Node 26.15.0, Windows PowerShell | Public `stop-running.ps1` entry, real CIM identities and `taskkill`; receipt writer and cleanup; direct blocking runtime; cooperative supervisor; missing control token; generic/Next-like foreign listeners; stale/reused identities and recycled port; unrelated sentinel/caller preservation | 43/43 passed |
| Same host, Ubuntu Linux x64 under WSL2, Node 24.11.1 | Public `stop-running.mjs` entry, `/proc` boot/start identities and `lsof`; same cases plus a TERM-resistant owned listener requiring KILL | 45/45 passed |
| Windows existing regression suites | Service supervisor; supervised production plans and scheduler lifecycle; shared CLI/adapters; dashboard extension stop; bridge launcher and startup credential isolation | 75/75; 72/72; CLI passed; 9/9; bridge launcher passed |
| Windows required checks | `pnpm -r typecheck`; run-state, claude-runner, jobs, tasks, MCP and lessons self-tests; diff whitespace; leak scan including untracked files with private denylist required | All passed |

The configured local runners were Windows Node and a checksum-verified temporary
Linux Node distribution inside WSL, with `lsof` already installed. Existing
Linux/macOS CI registration is unchanged. These are process fixtures and source
checks, not native Claude Code or Antigravity UI sessions or a live Next build.
Standalone Linux outside WSL, macOS, and hostile local races remain unverified.

## Review delta evidence

The additional entry-point suite copies the actual launcher and standalone
coordinator into a disposable fixture. Dependency installation/native preparation
are harmless stand-ins, the stock launcher's single fixed port literal is mapped
to an ephemeral port, and the real supervisor runs an owned stand-in web role.
Only the copied identity collector receives missing/throwing metadata faults;
production has no fault-injection environment option or new port option.

The suite exercises interleaved starts before the listener binds, a failed
contender and its cleanup, later successful takeover of a confirmed dead owner,
invalid/reused/unreadable records, simultaneous exclusive registration, an
unobservable live claimant, direct and supervised entry points with available,
missing and failed metadata, refusal of unclaimed fallback, cooperative stop
without a fallback receipt, and the actual standalone coordinator with no
inherited workspace environment. The coordinator fixture's upgrade deliberately
fails and its restart shim is absent; no installation or live restart occurs.

All three separate negative controls fail against reviewed commit
`812e2b5e92a500671bc22e680272e42840a1f8ae`: the contender overwrites the receipt,
missing metadata aborts the launcher before listening, and the standalone
coordinator fails to stop its owned listener without an inherited workspace.
Replay with `node ops/scripts/launcher-ownership.selftest.mjs --baseline <commit>
--case competition` (or `metadata`, `coordinator`); failure is expected only for
the baseline. The normal suite is registered in existing Linux/macOS CI.
All three baseline failures were verified on both Windows and Linux/WSL; the WSL
controls read a source-only fixture exported from that exact baseline commit.

Final delta source-tree results: Windows Node 26.15.0 entry-point suite **47/47**
and stop suite **44/44**; Linux/WSL Node 24.11.1 entry-point suite **47/47** and
isolated stop-suite rerun **46/46**. Windows pipeline **182/182**, supervisor
**75/75**, supervised start **72/72**, shared CLI/adapters and bridge startup
passed. Typecheck and the six required package suites passed on the integrated
stage source. A first WSL stop-suite attempt hit its existing 15-second direct
fixture readiness timeout with empty child output while other validation ran;
the unchanged isolated rerun passed. The cause was not established and the
deadline was not relaxed. macOS remains unverified.
