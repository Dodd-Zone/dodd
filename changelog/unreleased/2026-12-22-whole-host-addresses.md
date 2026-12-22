---
type: Fixed
summary: "A repository is read only from an address on GitHub's own host — Dodd compares the host as a whole."
---

## What changed
- `repoFromRemoteUrl` in `packages/core-lib/src/repo-url.mjs` reads `owner/name` only when the host of the address is exactly GitHub's. An ssh host alias (`git@work:owner/name`) works as before, because only your ssh configuration knows which machine it stands for. Without a user, the alias needs GitHub's host name as a part of its own, as in `github.com-work`.
- Presence, `release.mjs`, the Proposals page and the `proposals-intake` job read the repository of a checkout this way. For an `https` remote on another host they name none, and `release.mjs` asks for `--repo <owner/name>`.
- The Git guard compares whole host names too.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
