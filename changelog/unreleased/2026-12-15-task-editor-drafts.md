---
type: Fixed
summary: "The task editor no longer loses typing during a slow save, never overwrites notes or fields saved elsewhere, closes on one Done press, and refuses an empty title."
---

## What changed
- Notes typed while a save is out stay a draft; Done saves them too (V60-11).
- Saving one task field no longer empties or unfocuses the field you moved to. A field you only tab through saves nothing and follows the saved value, and a failed save keeps your text beside its error (V60-11).
- When the notes were changed elsewhere (another tab, a Claude session) under a draft, the editor shows the conflict and saves nothing until you choose Keep mine or Take theirs. Clean notes follow the saved version. The browser draft now stores the notes it was typed over, so a conflict also shows after a reload or when the notes changed while the tab was closed (V60-12).
- One press or tap of Done saves the field being typed in and closes the editor; it stays open when any save it waited for failed, and is no longer disabled while a save is out (V60-80).
- An empty or blank title is refused with a message and "Put back"; the save state says "Title needed" instead of "Saved" (V60-82).
- New end-to-end case `tasks.drafts` covers these with held-back saves.
