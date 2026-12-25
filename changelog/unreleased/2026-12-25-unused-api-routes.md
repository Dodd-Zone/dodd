---
type: Removed
summary: "Nine routes of the dashboard's API that no page asks — a script of yours that reads one of them gets a 404."
---

## What changed
- Gone: `GET /api/activity`, `/api/pulse`, `/api/reports`, `/api/reports/render`, `/api/roadmaps`, `/api/tags`, `/api/views`,
  `/api/items/render` and `POST /api/items/create`. The pages read the same data without them.
- `POST /api/fs` no longer takes `op: "reveal"`: no page offers it.
- `GET /api/lessons` no longer returns `rungLabel`, `held`, `maxNewPerWeek`, `firedTotal14`, `queueUpdated`, `expiryDays` and `currentSet`, and the `tabs` of
  `GET /api/inbound` no longer have `renderer`.
- `DODD_FRAMEWORK_PLUGINS_DIR` is not read any more. In `views.yaml` the fields `group`, `rail`, `description` and `hideEmpty` are gone.

## Upgrade steps
- **Optional:** a script that reads one of these routes takes `GET /api/feed` for the activity, `GET /api/items?kind=report` for the
  reports and `GET /api/items` for the items. The others have no replacement.
