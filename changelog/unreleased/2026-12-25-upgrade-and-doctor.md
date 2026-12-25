---
type: Fixed
summary: "Updates and doctor say what to do — a mismatched release folder, two services on one port, a failed git status, Codex settings that no longer fit and a backup beside a running Dodd are named."
---

## What changed
- An update that stops at a release folder that is not the planned one, or at a download whose hash does not match, says how to go on. The hints about the pack lock name `packs.mjs lock --preview`.
- After an update, the settings of Codex that no longer fit are listed at the end.
- `doctor.mjs` fails when `DODD_MCP_PORT` is the dashboard's own port.
- A failed `git status` is reported as "not known", not read as a clean checkout (`doctor.mjs`, `versions.mjs adopt`, `dodd packs add`).
- The release check no longer calls a link into a folder that may not be read a dead link, and its `git status` leaves the index alone.
- A pack service under a running supervisor is called supervised only when the supervisor has a running role for it.
- `state-backup.mjs create` and `restore` warn when Dodd still runs for the workspace.
- A pack's page in System > Versions and updates no longer says it can be updated alone when it cannot.
- The setup guide names the pack installer. One page lists the licences of what a download contains: `docs/licences.md`.
