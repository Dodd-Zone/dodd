---
type: Fixed
summary: "Dodd's guards read more spellings of the same commands, and a very long command always gets an answer in time."
---

## What changed
- The guards read more forms of a command: a text given to `watch`, the words and patches in a here-document, commands
  that Python or Node code starts, options that name the file to write, and curly quotes in PowerShell. The git guard
  also reads Git behind `timeout`, `xargs`, `cmd /c` and `bash -lc`. A spelling that can be read in two ways, such as
  `cd app*`, is judged both ways (docs/lessons.md, "How a shell command is read").
- A command longer than 4000 characters is checked for 7 seconds at most. Without an answer by then it is blocked with
  the advice to save its text in a file first.
- In Antigravity a commit message and the text of a pull request, issue or release are checked before they go out, as in
  Claude Code and Codex. The repository of the command's own folder counts (docs/lessons.md, "The git guard").
- A project's settings are saved only by the user on the project's page, like the answers to questions.
- The Dodd plugin is version 0.17.8.
