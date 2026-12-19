---
type: Fixed
summary: "A stalled command in the release-artifact acceptance run now fails its row by name, and a timed-out CI suite lists the processes still running, instead of the job hanging for 15 minutes with no sign of where."
---

## What changed
`upgrade-txn.selftest.mjs --part 4` hung until the 15-minute suite limit three times on Linux CI, with no output. Its first
`update-acceptance --artifacts` run had a 15-minute limit, the same as the runner's, and each command inside it 30 minutes.

- `update-acceptance.mjs`: in the `--artifacts` and `--faults` runs a command that does not exit within 3 minutes
  (`DODD_UPDATE_ACCEPTANCE_CMD_TIMEOUT_MS`) is stopped and its row fails, naming the command, its pid and what it printed. A new
  `hang` fault proves it.
- `upgrade-txn.selftest.mjs`: the full acceptance run has a 5-minute limit and prints its progress and newest logs if it stalls.
- `lib/parallel-runner.mjs`: a suite stopped at the time limit first has its process tree (pid, parent, age, command) listed in the log,
  and an entry can carry its own shorter `timeoutMs`. `upgrade-txn.selftest.mjs --part 4` gets 5 minutes in `ci-parallel-selftests.mjs`; setting `DODD_SELFTEST_TIMEOUT_MS` overrides that, up or down.

No install behaviour changes. The root cause of the hang is not yet known; the next occurrence will name the stalled command.
