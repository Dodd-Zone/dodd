# Worktrees (`dodd wt`)

`dodd wt` (create, list, status, verify, land, cleanup, review tiers), the
Stop-hook verify, the Worktrees page with Today rows and task chips are the
**Worktrees pack** (`worktree-monitoring`, repository
`Dodd-Zone/dodd-pack-worktree-monitoring`). Its `docs/worktrees.md` is the full
reference: commands, profile keys, verify levels, review tiers, cleanup and its
ledger, and the state files.

What the core keeps:

- **`dodd wt`** (`ops/scripts/wt.mjs`) runs the pack's `wt` command through the
  pack gate, and no other pack's. Without the pack, or with it off or held, it
  prints "the Worktrees pack is not installed or is off" with the reason and
  exits 2 (modules-and-packs.md, "Pack commands").
- **The Stop hook** (`plugins/dodd/hooks/verify-hook.mjs`) passes the Stop
  payload to `dodd wt hook-stop` and allows the stop when the pack is absent,
  off or fails. Antigravity's Stop hook uses the same function.
- **The git guard** keeps its own reader of `profiles/` and project files (for
  base and protected checkouts), so it guards with or without the pack. A
  profile-schema change in the pack must be mirrored there.
- **Presence, notices and task fields** (`worktree`, `branch`, `repo`, `pr`) are
  core data the pack reads and writes.
- **State paths** stay where they were (`.dodd/worktrees.jsonl`,
  `wt-ledger.jsonl`, `verify/`, `wt/`), owned by `pack:worktree-monitoring` in
  the state layout; the pack's scan is `.dodd/packs/worktree-monitoring/scan.json`.
- **The `add-folder` skill** works for any worktree.

Upgrade order: install the Worktrees pack 0.2.0 or later before core v0.50.
Migration `0013-optional-workflow-packs` says so when a workspace with
`profiles/` has an older pack.
