---
type: Fixed
summary: "The task editor no longer loses typing during a slow save, never overwrites notes saved elsewhere without asking, closes on one Done press, and refuses an empty title."
---

## What changed
- Notes typed while a save is out stay a draft; Done saves them too (V60-11).
- Saving one task field no longer empties or unfocuses the field you moved to. A field you only tab through saves nothing and follows the saved value. An edit that did not save stays in its field marked "Not saved" with the reason, until it saves or Escape puts back the saved value; leaving the field again retries it (V60-11).
- When the notes were changed elsewhere (another tab, a Claude session) under a draft, the editor shows the conflict and saves nothing until you choose Keep mine or Take theirs. Clean notes follow the saved version, and a draft that already matches the saved notes is no conflict: it is dropped and the task opens in read mode, also when the save that wrote it replied after its editor closed. The browser draft stores the notes it was typed over, so a conflict also shows after a reload or when the notes changed while the tab was closed; a late save reply no longer removes another editor's stored draft (V60-12).
- Single fields stay last writer wins: after a change saved elsewhere, your edited field says so and saves your value over it when you leave it again.
- One press or tap of Done saves the field being typed in and closes the editor. It stays open, with focus on the field, while a save it waited for failed or a field edit is unsaved, and it is no longer disabled while a save is out (V60-80).
- An empty or blank title is refused with a message and "Put back"; the save state says "Title needed" instead of "Saved" (V60-82).
- New end-to-end case `tasks.drafts` covers these with held-back saves.
