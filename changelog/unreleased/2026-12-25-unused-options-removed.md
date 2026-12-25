---
type: Removed
summary: "Options, script addresses and library names that nothing used are gone, `lessons.mjs migrate coverage` among them."
---

## What changed

- `lessons.mjs migrate coverage`. `migrate ki`, `migrate gotcha` and `migrate memory` stay.
- `scratch-sweep.mjs --cap-gib` and `--cap-min-age-hours`: with its default setting the cap never removed anything the age rule had not already taken. A command of your own that still has one of them ends with exit 2 and removes nothing: take the option out. `--warn-gib` (20) prints a line when more is left.
- `entry-smoke.mjs --base`, `--files` and `--all`: it runs every entry point, or the ones named with `--entry`.
- `update-acceptance.mjs` without `--artifacts` or `--faults`, and the options of that run: `--from`, `--candidate`, `--repo`, `--evidence`, `--keep-install`, `--dashboard`, `--json`. An unknown option now ends with exit 2.
- `run-scripts.mjs --concurrency` and `DODD_SCRIPT_CONCURRENCY`.
- The fields `platform`, `folder`, `required_connectors` and `created` of a job. A job that has them still loads.
- For pack authors: `loadEnv`, `requireEnv` and `openDb`'s `schemaPath` in `@dodd/core-lib` (`openDb` now ignores it and makes no tables: run your schema yourself with `db.exec`); `verifyArtifact`, `planDisable` and `chooseVersion` in `@dodd/core-lib/pack-host`; `focusStep`, `compareFocus`, `trashedNotes`, `PRIORITIES`, `CLOSED`, `taskFromText`, `isTracked`, `isWorkScope` and `workCounts` in `@dodd/tasks`; and further unused names in `@dodd/job-config`, `@dodd/claude-runner`, `@dodd/run-state`, `@dodd/content-index`, `@dodd/lessons` and `@dodd/jobs`. React components come from `@dodd/ui`; of the addresses `@dodd/ui/<component>` only `button`, `count-badge`, `tooltip` and `icons/react` stay.
