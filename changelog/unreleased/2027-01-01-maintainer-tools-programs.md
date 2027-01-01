---
type: Changed
summary: "The maintainers' own scripts find git, gh and other programs like the rest of Dodd does on Windows: in PATH."
---

## What changed
`evidence.mjs`, `changelog-check.mjs`, the design gates and a few helpers of the tests used Windows' own order. Now every
script of `ops/scripts` that starts a program by its name takes it from `PATH`, and `child-process.selftest.mjs` checks that.
A command that `evidence.mjs run` records still finds its programs as before. Nothing that an installed Dodd runs changes.
