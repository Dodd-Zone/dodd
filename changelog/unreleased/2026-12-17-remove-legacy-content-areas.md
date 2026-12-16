---
type: Removed
summary: "The meta area, initiatives, labs, intel and investigations are gone — work on Dodd is a normal mission, and unfiled session logs go to the general mission."
---

## What changed
- The content model no longer has the `meta/` area (initiatives, Dodd sessions, improvement reviews), `labs/`, `intel/` or `vault/investigations/`. The Library, doctor, the lessons and proposals intakes, project context and the content index stop reading them.
- `session_log_write` files a log in the folder that already records the session, else the home you name (`missions/<m>`), else the task's linked mission, else the parent session's mission, else `content/missions/general/sessions/`. The general mission's `README.md` is written on the first log there when it is missing. `home` no longer takes `meta` or `meta/initiatives/<i>`.
- The dashboard drops the Investigations workbench (`/missions/investigations`, `/api/investigations*`, the old `/investigations` and `/library/investigations` redirects), the investigation rows in Needs you and on Today, the "Dodd itself" group on Missions, the Meta, Labs, Intel and Investigations Library views, and `kind: "initiative"` on `POST /api/missions/move`.
- `dodd_brief` lists active missions only. Task project links offer missions and project folders only.
- `dodd:improve` writes its report to `content/ops-runs/dodd-improve/`, which the intakes read; `dodd:maintain` writes to `content/ops-runs/dodd-maintain/`.
- A new workspace from `templates/workspace/` gets `content/missions/general/README.md` instead of `content/meta/`.
- Removed `ops/scripts/migrate-investigation-triage.mjs`.
- Roadmaps no longer read an `initiatives:` list.
- Capture's `intelDomain` and `toIntelDomain` request fields are now `domain` and `toDomain`.

## Upgrade steps
- **After:** move anything you keep from `content/meta/`, `content/labs/`, `content/intel/` and `content/vault/investigations/` into a mission with `move-content.mjs`. `doctor.mjs` lists leftover folders as "not in the Library".
- **Verify:** `node <core>/ops/scripts/doctor.mjs --ws <workspace>` shows no `meta area` row.
