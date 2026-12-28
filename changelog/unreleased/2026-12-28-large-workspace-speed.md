---
type: Fixed
summary: "A workspace with thousands of notes answers faster — a project's page reads its tasks, missions and numbers once instead of several times, a changed task no longer has every mission and session log looked at again, and the first search with Ctrl K after a start no longer reads the tasks anew for each part of the session list. A changed content.yaml now shows at once instead of after up to 30 seconds."
---

## What changed

- The scan of the documents is kept for each content folder by itself (`lib/scan.ts`, `reuseWhileRootsUnchanged` in `lib/content-watch.ts`): a change is looked for in its own folder only. What also depends on files elsewhere, such as the checks of Library health, still starts anew after every change.
- The parts of one page share one read of the tasks, the missions and the shared counter. The next request reads again.
- The last activity of the missions no longer goes through all session logs for each mission.
- On Linux the folders are watched by `lib/watch-folder.ts` and no longer by Node's recursive watcher, which threw an error that nobody could catch when a watched folder became a file or was shut, and heard nothing more of a folder that was removed and made again. A later change there now shows at once instead of after up to 30 seconds, and while a folder is shut pages are only slower until it is open again. Deleting many missions at once no longer holds the dashboard for seconds, and after more changes in one go than Linux keeps for a program (16,384 as a rule) every folder is watched anew.
- Ctrl K watches a content folder that was deleted and made again on a drive that gives it the old file number, as ext4 does. A later change there took up to 30 seconds to show.
