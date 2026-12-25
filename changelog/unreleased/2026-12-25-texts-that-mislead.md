---
type: Fixed
summary: "Instructions and docs pages match the program again — the dodd:admin, dodd:ship and dodd:run prompts, the pack lock, widget, architecture, jobs and shipping pages, and the workspace template README."
---

## What changed
Text only.

- `dodd:admin`: asks for a changelog fragment, not a CHANGELOG line; one-file session logs;
  the scheduler as a supervised process; no pointers to parts that don't ship.
- `dodd:ship` and `docs/shipping.md`: core PRs land through the merge queue; `main` has a
  GitHub ruleset; `dodd wt create` is the Worktrees pack's command; the update acceptance's
  full run is described as one that can't run here.
- `dodd:run`: shorter, and no longer sends files to `_template/` folders that don't ship.
- Docs: `dodd packs lock` writes the pack lock; the widget page's Summary button writes one
  file and pushes nothing; the core modules and packages are listed as they are.
- The workspace template README no longer says to edit the launchers.
