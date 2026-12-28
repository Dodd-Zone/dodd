# Connecting agents: `dodd sync`

`dodd sync <claude-code|codex|antigravity>` writes into an agent's home what a workspace needs: the MCP server, the hooks, the instruction file and, once [attached](attach.md), the skills.
Details per agent: [Codex](codex.md), [Antigravity](antigravity.md), [Attach](attach.md).

**With the agent-integration pack** (`dodd packs install agent-integration`) the pack's copy of the same scripts runs, and adds:

- `dodd sync <agent> --uninstall`: the home is as it was before the pack first changed it.
- Git checks: `pre-commit` refuses secrets, `pre-push` refuses protected branches. On in the workspace's repository, by choice in a project's. A hook manager stays in control, and a hook that is there
  keeps running.

**Without it** (not installed, off, held or damaged) the core's own copy runs. `dodd doctor` says which one, under **Agent integration**.

## Going back to the core's copy

1. Take out the pack's Git checks while the pack is there: `DODD_CORE_ROOT=<core> node <pack>/bin/agent-sync.mjs git-checks --uninstall --ws <workspace>`. If you forget, the hooks stay, find no
   checker and let every commit through with a note.
2. If you like, `dodd sync <agent> --uninstall` for each home.
3. Switch the pack off. The core's copy finds the same registration.

## For who changes it

- New behaviour goes into the pack. A repair in the core's `claude-sync.mjs`, `codex-sync.mjs` or `agy-sync.mjs` goes into the pack's copy too; its `check-moves` compares them.
- The scripts ask the pack host for the command `agent-sync`; only the pack `agent-integration` may give it. `DODD_AGENT_SYNC_BUILTIN=1` stops the pack from being asked again by its own call. If the
  host can't be read, the core's copy runs.
- Doctor checks Claude Code against the core's copy directly. A pack that writes something else there must change that first.
- Tests: `agent-integration-fixture.selftest.mjs` (the core's copy), `agent-integration-shim.selftest.mjs` (the handing over).
- `@dodd/core-lib/command-quote` quotes an argument of a command that goes into an agent's settings.
