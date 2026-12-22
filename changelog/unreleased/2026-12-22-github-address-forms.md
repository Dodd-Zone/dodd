---
type: Fixed
summary: "The Git guard reads more forms of a GitHub address — its push rules, the release hold and the outward-text check recognise a repo by its address in every usual form."
---

## What changed
- The Git guard reads an address on GitHub in every usual form, for a push and for the `--repo` / `-R` value of a `gh` command. Local paths and other hosts are treated as before.
- `repoFromRemoteUrl` in `packages/core-lib/src/repo-url.mjs` reads the same forms, so presence, `release.mjs` and the Proposals page find the repo of such a remote too. Every address it read before gives the same repo.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
