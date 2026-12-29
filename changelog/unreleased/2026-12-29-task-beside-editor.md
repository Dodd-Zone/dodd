---
type: Fixed
summary: "A task can be changed while an editor saves its file: a paragraph for the end is no longer refused, and for a file that is only half saved Dodd says to try again."
---

## What changed
- When an editor saved a task's file at the moment Dodd read it, adding a paragraph to the notes could be refused with
  "changed since it was read". Now the paragraph goes behind what the editor saved.
- A file that was only half saved at that moment gave an error about its header, or the advice to repair it by hand. Now Dodd
  looks again a tenth of a second later: when the file can be read then, it says that another program is saving it and to try
  again. Nothing is written in that call. A file that stays damaged is refused as before.
