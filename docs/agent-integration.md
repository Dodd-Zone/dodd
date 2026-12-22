# Agent integration

`dodd sync <claude-code|codex|antigravity>` and the three scripts behind it
(`ops/scripts/claude-sync.mjs`, `codex-sync.mjs`, `agy-sync.mjs`) set up a host's
home to match a workspace: the MCP registration, the Dodd hooks, the generated
instruction file and, once attached, the skills. Package B moves this into the
agent-integration pack (`Dodd-Zone/dodd-pack-agent-integration`, pack id
`agent-integration`). The built-in code stays in the core as the fallback, and a shim
chooses which runs.

## Which code runs

Each sync script, and so `dodd sync`, first asks the pack host for the command
`agent-sync` from the `agent-integration` pack:

- **The pack is installed and active:** the command runs as
  `agent-sync <harness> <the script's arguments>` with the usual pack environment
  (`DODD_CORE_ROOT`, `DODD_WORKSPACE_ROOT`, `DODD_HOME`, `DODD_PACK_ROOT`), plus
  `DODD_AGENT_SYNC_BUILTIN=1` (see below). Its exit
  code is the script's exit code. `<harness>` is `claude-code`, `codex` or `antigravity`.
- **Anything else:** the built-in code runs, unchanged. That covers no pack, a pack that
  is off, held or incompatible, a pack whose command file is missing, another pack that
  declares the same command (only `agent-integration` may provide it), a workspace that
  cannot be found (the last `--ws`, else `DODD_HOME`; a bare `agy-sync` that finds the
  sibling `../dodd` itself is not delegated), and `--help`. When the pack is installed but
  not used (off, held, damaged, or claimed by two folders), one line on stderr says so;
  stdout stays the script's own, so a `--json` caller is not affected.

The shim itself sets `DODD_AGENT_SYNC_BUILTIN=1` for the pack's command. A built-in
script started with it runs its own code, so a call is never handed back to the pack,
whatever the pack does. The shim fails open: it never blocks sync because the pack host
could not be read.

The pack is code from the workspace's `moduleRoots`, run by `dodd sync` and by doctor's
sync checks. That is the trust model of every pack command (`dodd wt` too): install only
packs you trust.

**Doctor.** Its **Agent integration** section has one row, `agent-integration`. It is `ok` when the
pack is active. It is `info` when the pack is not installed, or installed but not used (with
the reason); `dodd sync` then runs the built-in copy. Its Codex and Antigravity rows run `codex-sync --check --json` and
`agy-sync --check --json`, so they go through the shim. Its Claude Code rows import
`checkStatusline` and `checkClaudeAttach` from `claude-sync.mjs` in-process and check
against the built-in expectations. The pack's sync is a byte-for-byte copy, so the two
agree. A pack that changes what Claude sync writes must route those rows through
`claude-sync --check --json` first.

Because the built-in code stays, installing, disabling or removing the pack never leaves a
host without sync. The built-in code is removed only when setup installs the pack by
default and the upgrade notes say so.

## Checks

`ops/scripts/fixtures/agent-integration.mjs` builds the fixture shared with the pack's
tests. It has two Codex homes that hold the user's own config and hooks, and a skipped
home. It has a Claude Code config dir with the user's settings, hook, enabled plugins,
status line, skill and other MCP server, and an Antigravity home with another plugin. It
also has two real Git repositories, one owned by a hook manager.
`agent-integration-fixture.selftest.mjs` checks the built-in syncs against it;
`agent-integration-shim.selftest.mjs` checks the delegation with an invented pack.

## The pack

The agent-integration pack (0.1.0 and later) runs the same sync from a copy of these
scripts. It adds what the built-in copy lacks:

- **Uninstall.** `dodd sync <host> --uninstall` puts back what a home had before the pack
  first changed it: the Dodd MCP registration, the Dodd hooks, the status line and the
  Antigravity plugin folder. Everything else stays.
- **Git checks.** `pre-commit` refuses staged secrets and `pre-push` refuses protected
  branches. They are on by default in the workspace repository and opt-in per project
  repository. A hook manager (`core.hooksPath`) is left in control, and an existing hook is
  chained.

Its own `docs/agent-integration.md` has the details. The hooks that sync registers still run
from this core (`plugins/dodd/hooks/`); the pack registers the same commands, so a Codex trust
given to them stands.

## Upgrade to 0.52

Nothing changes until you install the pack: sync keeps running the built-in copy, and doctor's
**Agent integration** row says so. To move sync to the pack:

1. Clone `Dodd-Zone/dodd-pack-agent-integration` beside the workspace and add its `modules`
   folder to `moduleRoots` in `dodd.config.yaml`.
2. Run `dodd sync <host>` (or the script) once per home, as before. The pack records what each
   home has before its first change, then syncs. A full sync also sets up the Git checks in the
   workspace repository and prints one line about it on stderr.
3. Check: doctor shows `agent-integration: pack active`, and `dodd sync <host> --check`
   exits 0.

To go back:

1. Remove the pack's Git checks while the pack is still there:
   `DODD_CORE_ROOT=<core> node <pack>/bin/agent-sync.mjs git-checks --uninstall --ws <workspace>`.
   This covers the workspace and every opted-in repository. In PowerShell, set
   `$env:DODD_CORE_ROOT` first. If you skip this step, the hooks stay; once the pack folder is
   gone they find their checker missing and let every commit through with a note.
2. Optionally, run `dodd sync <host> --uninstall` for a home to put it back as it was before the
   pack's first sync. For a home the built-in sync set up earlier, that is the built-in
   registration.
3. Turn the pack off or remove its `moduleRoots` line. The built-in copy takes over and finds
   the same registration current.

## Deprecated: the built-in copy

Since 0.52 the built-in sync (`claude-sync.mjs`, `codex-sync.mjs`, `agy-sync.mjs` and their
libraries) is the fallback, not the place to change sync. New sync behavior goes into the pack.
A fix to the built-in copy must also go to the pack's copy (its `scripts/moves.json` and
`check-moves`). The built-in copy is removed once fresh setup installs the pack by default; the
release notes of that version say so. The script paths and `dodd sync <host>` stay the entry
points either way.

`quoteCommandArg` (`packages/core-lib/src/command-quote.mjs`, `@dodd/core-lib/command-quote`) quotes one argument of a command that sync writes into a host's settings; a pack loads it with `importCore`.
