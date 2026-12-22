---
type: Fixed
summary: "Text helpers read their input once — session logs, repo URLs, the instance block and the Related list give the same results in linear time, and Windows line endings and URL endings are understood everywhere."
---

## What changed
Several helpers used patterns whose cost grew faster than the text. They now read each line or character a fixed number of times. Results are the same as before, except where this list says otherwise:

- **Instance block:** the staging tools, `upgrade.mjs` and the session hook share one lookup in `dodd.config.yaml`. With Windows line endings the instance name and `staging: true` are now found on any line of the block; the staging tools and `upgrade.mjs` found them only on the first.
- **Repo from a URL:** the account choice, the proposals and the git guard share one function, `packages/core-lib/src/repo-url.mjs`. Slashes and `.git` at the end of a URL, in any order, name the same repo. The git guard also reads `--repo` values this way, and `publish-release.mjs` recognises its own origin in every such form. A text over 2,048 characters is not a repo URL.
- **Session logs:** the YAML blocks of a log are found in one pass. A block over 100,000 characters is reported as skipped, in the log's check and in the intake, and the rest of the log still counts.
- **Dashboard:** adding a link to a note's Related list and taking one out write exactly the same text.
- **Codex runs, quotas, state folders and the MCP status check:** the same answers and messages.
