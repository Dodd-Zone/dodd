---
type: Fixed
summary: "`--allow-stopped <pack>` now also works for a pack that is pinned in `dodd.packs.lock.json` — the update refused it although its own message offered the option. The pack stays installed and held, and its pin still names the installed release."
---

## What changed

- Only the packs you name pass, and only because the new core is outside their range. Any other problem with the lock still refuses, also for a named pack: changed files, a pin for another version, a moved tag.
- While a pinned pack is held this way, name it again at each update, also when only another pack moves. The refusal says so.
- The installed version runs the update, so this helps from the first update after this one.
