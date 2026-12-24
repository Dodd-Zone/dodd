---
type: Added
summary: "Update one pack alone — a pack row in Versions and updates has its own Update button, and the core and the other packs stay."
---

## What changed
- System > Versions and updates: a pack row with a newer release has **Update**. It installs that pack's newest release that
  fits the installed core. The core, the other packs and their pins stay; the dashboard restarts; a failed update goes back by
  itself. The core's row has the same button for the update of everything.
- From a terminal: `update.mjs --only <pack id>` or `upgrade.mjs --only <pack id>`.
- `GET /api/install/update?only=<pack id>` and `POST { "only": "<pack id>" }`.
