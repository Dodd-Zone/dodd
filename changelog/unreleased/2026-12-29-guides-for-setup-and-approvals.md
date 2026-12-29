---
type: Fixed
summary: "The guides for setup and for approvals say what Dodd does today, and name the oldest Git that works, 2.25."
---

## What changed

- The README and `docs/setup.md` name Git 2.25 as the oldest that works. `dodd packs trust` needs 2.29, and on Windows commits of the workspace by Dodd need 2.36.
- They say that setup starts the dashboard at the end without a question, and that it finds an agent only after you have started that agent once.
- `docs/setup.md` says that setup from a clone only lists the packs, and that a dashboard started by `dodd setup` or `dodd open` is not started again after a crash.
- `docs/lessons.md` says that the first lesson you accept on a computer also needs **Approve current set** in Review, and what happens to a lesson that isn't committed yet.
- `docs/dashboard/review.md` says when the notice "paused" is shown, and that an inbound request can also be opened at its source.
