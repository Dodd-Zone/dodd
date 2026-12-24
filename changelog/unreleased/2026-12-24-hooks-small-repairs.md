---
type: Fixed
summary: "Small repairs in the hooks: Dodd's guard judges more calls like their plain form, and it answers long calls sooner."
---

## What changed
- The guard reads a shell command with its plain variables filled in and with the commands inside it. `.dodd` as a whole
  is protected like its parts (docs/lessons.md, "The guard").
- What names `.dodd`, the installed Dodd or the settings that switch its hooks on is stopped unless the program is known to
  be harmless. Daily work beside it passes: a copy into the workspace, a trial folder, a text in one of Dodd's own tools.
- It reads PowerShell on one line, `cmd` from Git Bash and code in a here-document like their longer forms.
- An agent no longer edits the installed core, an installed pack or the settings that switch Dodd's hooks on. Every other
  setting stays free, and so does a worktree.
- Only the user answers a question of `decision_ask`: an agent reads it, but neither writes nor sends the answer.
- While a release is being prepared, a merge through a tool or through GitHub's API follows the same rule as
  `gh pr merge` (docs/tasks-and-mcp.md, "Merges during a release").
- Antigravity: a command is also checked from the folder it names itself.
- Every hook reads its input in the same way, also when a harness hands it over as a file.
- The Dodd plugin is version 0.17.5.
