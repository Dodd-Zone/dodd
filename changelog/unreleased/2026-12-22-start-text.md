---
type: Changed
summary: "`dodd start` answers at once and says why a start is refused."
---

## What changed
`dodd start` prints `Starting Dodd` before it reads the config (not with `--plan` or
`--json`). When a launch adapter's check refuses, the reason now follows the state
word, on stderr. For a missing or old dashboard build, it also prints the command to
run next. A launch adapter can declare in `launch-adapter.json`, beside its entry,
that its `start` makes the checks itself; core then skips the separate `check`, and
only when the pack lock pins both that file and the entry (`docs/configuration.md`,
`launch.strategy`). No current pack declares it, so a start takes as long as before
until a pack release does.
