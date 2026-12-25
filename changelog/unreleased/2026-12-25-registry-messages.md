---
type: Fixed
summary: "Clearer messages for a wrong project.yaml or machine.yaml — with the file and the line of the mistake; and the `ship` skill says how to remove a finished worktree."
---

## What changed

- Doctor, `validate`, the dashboard and the git guard name the file and the line of a YAML mistake in a `project.yaml` or in `.dodd/machine.yaml`.
- `docs/shipping.md` and the `ship` skill say which worktrees `dodd wt cleanup --yes` removes and what to do with the others.
