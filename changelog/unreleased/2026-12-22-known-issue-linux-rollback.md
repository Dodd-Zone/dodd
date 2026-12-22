---
type: Changed
summary: "Known issue on Linux: a refused rollback can hang — dodd rollback prints why it refuses and that nothing was changed, and then sometimes does not end. Ctrl+C is safe."
---

## What changed
Nothing in the code. This names a problem that 0.64.0 has too and that this release does not fix.

`dodd rollback` refuses to go back to a release folder that was changed or is still in use, and says
that nothing was changed. On Linux the command then sometimes does not end. It was seen three times,
all in automatic test runs, and never on Windows.

Press Ctrl+C: nothing was switched, and the message above it says what to do next.
