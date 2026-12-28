---
type: Fixed
summary: "An upgrade never takes changes that it couldn't read for no changes — it read at most 1 MB of what Git answers and took a longer answer for an empty one, so an update that failed could reset your own changes in a single checkout."
---

## What changed

- `dodd update` and `upgrade.mjs` read an answer from Git up to 64 MB. If Git fails, is stopped or writes more, they refuse before anything moves and say why.
- With many changes the refusal names the first 20 files and how many more there are.
- A `CHANGELOG.md` over 1 MB no longer stops an update, and a pack's no longer hides its upgrade steps. One that can't be read ends the update with the reason.
- The `release-check` job says that a branch or the release tags couldn't be read, not "nothing new" or "up to date".
- `dodd doctor`, `versions.mjs adopt` and `dodd packs add` say in the same way why the changes aren't known; so does `staging.mjs status`. `move-workspace.mjs` says when it can't list a
  repository's worktrees.
- In a single checkout an update stops at a file that Git ignores when the new release has a file there, and names it. It used to replace yours without a word, and still does in a sparse checkout.
- In a single checkout a failed update copies files that you changed since it looked to `.dodd/updates/kept/` in the workspace before it goes back, and says so. Commits you made meanwhile stay under `refs/dodd/kept/`. One that stopped halfway through the files leaves none of the new release behind.
- `dodd update` and `upgrade.mjs` no longer end with "Up to date" when a pack's releases couldn't be listed or, in `dodd update`, fetched. `dodd packs install` says so, too, instead of "no release supports core …".
- The history of updates in the dashboard names these reasons.
- For maintainers: `evidence.mjs check` says when `gh` wrote more than 64 MB or did not finish within 30 seconds.
