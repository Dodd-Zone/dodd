---
type: Fixed
summary: "The Git guard reads more forms of a GitHub address — and the council scripts start GitHub's tool from the core folder."
---

## What changed
- The Git guard reads more forms of a GitHub address, for a push and for the `--repo` / `-R` value of a `gh` command. `ops/scripts/train.mjs` uses the same reader for its remote.
- The council scripts start GitHub's tool from the core folder. A script that uses `ops/scripts/lib/gh.mjs` gives `gh` the full path of a file.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
