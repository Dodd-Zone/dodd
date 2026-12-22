---
type: Fixed
summary: "Update now no longer asks you to close the dashboard's own launcher programs — on Windows, a program the launcher started beside the dashboard (a pack's service) no longer counts as blocking the update, and the updater waits up to about 20 seconds for an agent's Stop-hook verify to end before it refuses. It takes effect from the update after the one that installs it."
---

## What changed

- On Windows, the check Update now runs before it starts is a child of the dashboard. It stopped at
  its own ancestors and so never looked at the launcher's other programs, which then blocked the
  update; `dodd update --check` from a terminal did not name them.
- The excused programs are now those under the launcher: the highest `node`, `pnpm` or `cmd` parent
  of the dashboard whose command line names the core, a pack, the workspace or `start.bat`. A program
  started separately by an agent or terminal above it still blocks.
- When only Stop-hook verify jobs (`wt hook-stop`, `wt hook-verify`) block, the updater looks again
  for up to about 20 seconds; the output says that it waited.
- A workspace, core or pack folder with a typographic quote in its name, or with letters outside the
  PC's code page, no longer breaks this check.
- The updater that runs is the installed version's, so the fix helps from the update after the one
  that installs it.

## Upgrade steps

None.
