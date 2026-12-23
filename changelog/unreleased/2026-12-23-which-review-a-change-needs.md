---
type: Changed
summary: "For people who work on Dodd: the review tool says which review a pull request needs: two reviewers, one, or none for a small change — a full review with one score is refused, and approving small changes without a review is off by default."
---

## What changed
- `review-tier.mjs --pr` prints `review: { needed, reasons }` with `full`, `one` or `none`. The limits and our own accounts are in `.github/review-rule.json`, read at the pull request's base commit.
- A change to the `package.json` of a private package that only adds `exports`, for files of that package, no longer needs a full review.
- `council-status.mjs` writes "full review" or "one review" into a PASS, and refuses a full review with fewer than two scores. Two full scores are written `10, 10`.
- `council-queue-reporter` can approve small changes as "small change, no review needed" (`council-small.mjs`), only with the new setting `councilSmallChanges`. The merge queue accepts a PASS or exactly that text.
- `council-report.mjs` (read-only) shows which review the last merged pull requests needed, and picks small ones to look at later.

## Upgrade steps
- **Optional:** on the machine that runs the `council-queue-reporter` job, set `councilSmallChanges: true` in the `updates` module config to approve small changes without a review.
