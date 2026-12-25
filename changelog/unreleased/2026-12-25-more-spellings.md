---
type: Fixed
summary: "Dodd's guards read more spellings of the same commands, and a very long command always gets an answer in time."
---

## What changed
- The guards recognize more ways to write a command that an agent may not run. Where a command can be read in two ways,
  both are judged (docs/lessons.md, "The git guard").
- A command longer than 4000 characters is checked for 5.5 seconds at most. Without an answer by then it is blocked with
  the advice to save its text in a file first.
- In Antigravity a commit message and the text of a pull request, issue or release are checked before they go out, as in
  Claude Code and Codex. The repository of the command's own folder counts.
- The Dodd plugin is version 0.17.9.
