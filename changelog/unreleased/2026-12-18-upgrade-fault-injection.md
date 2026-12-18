---
type: Fixed
summary: "update-acceptance.mjs --faults rehearses the update and rollback transaction under injected disk faults, and a rollback whose journal cannot be written now ends in a sentence instead of a stack trace."
---

## What changed
- `node ops/scripts/update-acceptance.mjs --faults` runs the fixture world of `--artifacts` and then five fault rows (`f-state-write`, `f-journal-write`, `f-no-history`, `f-no-tools`, `f-damaged-previous`): after each, the link, `state.json` and the journal name one release, the command says what happened, and the next command is not blocked. No network, no `pnpm install`.
- `ops/scripts/lib/fault-preload.mjs` makes chosen `fs` calls fail with a chosen errno in a child process (`DODD_FAULTS`); `fault-preload.selftest.mjs` runs in CI.
- Fixed: `versions.mjs rollback --yes` died with a stack trace when the update journal could not be written (a full or failing disk). It now says "cannot write the update journal (EIO, at from.state.json). Nothing was switched, and the half-made journal was removed." `begin()` takes back its update lock, marker and transaction folder when the journal write fails, so the next command is not blocked; other errors from `begin()` (a layout mismatch) keep their own message.
- Documented in `docs/shipping.md`, "Upgrade and rollback fault injection".
