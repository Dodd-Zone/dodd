---
type: Fixed
summary: "Ending a background start early leaves no dashboard running on macOS and Linux."
---

## What changed
- `dodd start --background` that was ended in the moment its launcher came up (Ctrl+C, a timeout, `dodd stop`) could say that it did not start while the launcher and its dashboard went on, without a record that `dodd stop` could use. What comes up after the request now ends too.
