---
type: Added
summary: "A scheduled council-queue-reporter job posts the required dodd/council status on merge-queue commits as the council GitHub App, outside any workflow."
---

## What changed
- `ops/scripts/council-queue-reporter.mjs`, run by the new `council-queue-reporter` job of the `updates` module (token-free, shipped disabled, every minute when switched on): it lists the merge-queue groups of `stage`, judges each (every PR open at the head the group merged, with a council PASS bound to that PR into `stage` from the council app's bot) and posts `dodd/council` success or failure on the group commit with the app's installation token. A failed lookup posts nothing and is retried.
- `council-status.mjs` and the gates now work with the council GitHub App: the status is posted with the app's token, and only a status created by the app's bot counts. The `COUNCIL_STATUS_POSTERS` variable is gone. Machine settings: `DODD_COUNCIL_APP_BOT`, `DODD_COUNCIL_APP_TOKEN_CMD` (a JSON array that prints a token), or the `updates` module config `councilAppBot`, `councilAppTokenCommand`, `councilRepo`.
- `ci.yml` no longer has a `council-gate` job: a job of the group's own workflow is the PR's to edit, so it could not be the trust root. The ruleset pins `dodd/council` to the app instead; `docs/shipping.md` ("Landing: merge queue") has the design, the trust boundary and the setup order.
