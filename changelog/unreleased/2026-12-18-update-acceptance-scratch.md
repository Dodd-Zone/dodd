---
type: Changed
summary: "update-acceptance.mjs keeps its disposable install under the scratch root and deletes it when the run ends, after copying the reports and logs out."
---

## What changed
- Without `--out`, the run's folder is `<os temp>/dodd-scratch/<run-id>-update-acceptance` (`ops/scripts/lib/scratch.mjs`). It is deleted at the end, on failure, on Ctrl+C and on an error.
- `report.md`, `report.json` and `logs/` are copied first to `--evidence <dir>` (default `<os temp>/dodd-evidence/<folder name>`, outside the scratch root). Refused: an evidence folder under the scratch root or the install, or one that is not empty.
- `--keep-install` keeps the install as well; the scratch sweeper leaves it alone for 7 days.
- `--rows <id,id>` runs only the named rows, for a quick check of the tool itself.
- An explicit `--out <dir>` behaves as before: it is the caller's folder and is not deleted.

## Upgrade steps
- **Optional:** a script or runbook that read the report from the install folder reads it from the evidence folder now (or passes `--keep-install`).
