---
type: Changed
summary: "System > Versions and updates lists the core and every pack in one place, in place of Dodd status and Packs."
---

## What changed
- The core and every pack are rows of one list: installed version, newest release, and one state with its reason.
- A row opens beside the list with what the core or the pack is: pages, jobs, settings, folder and release.
- Update now is one update of the core and every pack, as before, and says what it takes. Restart and Check for releases stand above the list.
- A pack is turned on or off with the switch on its row, and the row says what came of it.
- Migrations with their commands, what waits for a release, and the update history stand under the list.
- An update or a restart that another window started is followed instead of started again, and the page loads again when the dashboard is back.
- A file or folder that can't be read is named, and never shown as "none" or "not checked yet".
- A question or notice of the dashboard closes when the browser goes back to another page, and does nothing. On an Android phone, Back closes only the question.
- The old addresses of Dodd status and Packs lead to the new page, and messages about updates and packs name it. `status` in `display.pages` has no effect any more, since the page is always shown.
- For people who build on Dodd: `GET /api/install/history` lists past updates, one row for each attempt (`docs/dashboard.md`, "Versions and updates").

## Upgrade steps
- **Before:** a pack whose range excludes the new Dodd blocks the update before anything changes. Update that pack together with Dodd, or turn it off.
