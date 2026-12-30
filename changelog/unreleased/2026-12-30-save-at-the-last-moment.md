---
type: Fixed
summary: "What an editor saves into a task, a note or a mission README in the very moment that Dodd replaces the file now stays, too."
---

## What changed
- Dodd looked at the file right before it replaced it, but what another program wrote into it between that look and the
  replacement was lost without a word. Dodd now looks at the old file again afterwards. When something was saved there, that
  file goes back in place, and Dodd puts its change into the new text or refuses it, with the same answers as before.
- An editor that has only begun to save goes on in the same file.
- Still open: a program that saves by putting a new file in place of the old one, or that deletes or moves the file, in the
  very instant of the replacement. That time is about half as long as before, but Dodd can't close it.
- Also still open: a program that has opened the file but changes it only after Dodd has finished its save.
- On a drive that can't give a file a second name (exFAT, some network drives), it stays as it was before.
- What a crash in the middle of a save leaves beside the file (`….tmp`) goes with a later save of that file, after a day,
  unless another program may have saved into it.
