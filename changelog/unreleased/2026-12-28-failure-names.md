---
type: Fixed
summary: "A failed chain of commands is named by the line that says why it failed, not by its first line — and a workspace can list answers that are no failure."
---

## What changed

- **Names of failures:** the last line that looks like an error names the failure. Before, a chain whose first step printed `OK: CPU 20%` was counted as the failure "OK: CPU". Without an error line the first line names it, as before. So it does when the error stands right below a line such as `password:`, because it could be the value.
- **A summary such as `1 failed, 3 passed`** names a failure only when no other line says why.
- **Denied calls** and refusals of an agent's own tools, such as its editor, keep their first line.
- **New setting `lessons.notFailures`** in `dodd.config.yaml`: answers that are no failure although the command ends with an error code. `dodd doctor` names a broken entry.
- **Old counts stay as they are.** For up to 30 days the same failure can stand in `lessons.mjs facts` under its old and its new name, and its count starts again under the new one. A lesson candidate that you already decided can come once more under the new name.

## Upgrade steps

- **Optional:** list the answers that are no failure under `lessons.notFailures` in `dodd.config.yaml`.
- **Before going back to an older Dodd:** take `lessons` out of `dodd.config.yaml`. An older Dodd refuses the whole file because of it: paused jobs run again and Claude jobs stay off.
