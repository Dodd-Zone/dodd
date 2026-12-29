---
type: Fixed
summary: "When an editor is just saving a task's file, Dodd says so and asks to try again, instead of advice that doesn't fit."
---

## What changed
- When an editor saved a task's file at the moment Dodd read it, adding a paragraph to the notes could be refused with
  "changed since it was read". Now it says that another program is saving the file and to try again.
- A file that was only half saved at that moment gave an error about its header, or the advice to repair it by hand. Now Dodd
  looks again a tenth of a second later: when the file can be read then, it says that another program is saving it and to try
  again. Nothing is written in that call. A file that stays damaged is refused as before.
