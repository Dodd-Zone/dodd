---
type: Fixed
summary: "After the computer was cut off, `dodd start` no longer refuses because another program has got the process number that Dodd had."
---

## What changed

- `dodd start` could say "Dodd is already starting" or "Dodd already runs on another port" although nothing of Dodd ran. The way back after a crashed update (`--recover`) could refuse in the same way.
- Two cases are repaired: another program gets the number just while Dodd looks, and, on Linux, the number belongs to a part of another program (a thread) since the computer was started again.
- What Dodd can't find out still counts as running. `dodd start` and `dodd stop` then name the file that holds the claim and say when it is safe to delete it.
