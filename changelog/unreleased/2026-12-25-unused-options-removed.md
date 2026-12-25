---
type: Removed
summary: "Options, script addresses and library names that nothing used are gone, `lessons.mjs migrate coverage` among them."
---

## What changed

- `lessons.mjs migrate coverage`. `migrate ki`, `migrate gotcha` and `migrate memory` stay.
- `scratch-sweep.mjs --cap-gib` and `--cap-min-age-hours`: with its default setting the cap never removed anything the age rule had not already taken. A cap you set yourself no longer applies. `--warn-gib` (20) prints a line when more is left.
- `entry-smoke.mjs --base`, `--files` and `--all`: it runs every entry point, or the ones named with `--entry`.
- `update-acceptance.mjs` without `--artifacts` or `--faults`, and the options of that run: `--from`, `--candidate`, `--repo`, `--evidence`, `--keep-install`, `--dashboard`, `--json`. An unknown option now ends with exit 2.
- `run-scripts.mjs --concurrency` and `DODD_SCRIPT_CONCURRENCY`.
- The fields `platform`, `folder`, `required_connectors` and `created` of a job. A job that has them still loads.
- For pack authors: `loadEnv`, `requireEnv` and `openDb`'s `schemaPath` in `@dodd/core-lib`; `verifyArtifact`, `planDisable` and `chooseVersion` in `@dodd/core-lib/pack-host`; `focusStep`, `compareFocus`, `trashedNotes`, `PRIORITIES`, `CLOSED`, `taskFromText`, `isTracked`, `isWorkScope` and `workCounts` in `@dodd/tasks`. React components come from `@dodd/ui`, no longer from `@dodd/ui/<component>`.
