---
type: Added
summary: "System has a new page, Providers: from which folders Dodd reads the sessions of Claude Code, Codex and Antigravity."
---

## What changed
- On the page Providers each folder has a row with its number of sessions, the last one, and whether it can be read, is missing or holds no sessions.
- Further folders from `agentHomes` in `.dodd/machine.yaml` that are missing or hold no sessions show here. The Sessions page names a missing one, too.
- Entries of that list that are skipped, and a file that can't be read, are named above the list.
- The page only reads. Folders are shown short, and full paths never reach the browser.
- "Recently read" shows, for each folder and day, how many new sessions there are, the newest eight days first. A session counts as made when its file was made in that folder, so a copied or restored folder shows its sessions as new on that day.
