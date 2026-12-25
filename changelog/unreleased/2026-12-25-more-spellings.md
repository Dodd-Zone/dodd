---
type: Fixed
summary: "Dodd's guards read more spellings of the same commands — a command that only reads or links something isn't held up, and one that changes it gets the same answer in every form."
---

## What changed
- These pass now although they name a protected place, because they only read it or point to it: a link made with
  `New-Item -ItemType Junction ... -Target <folder>`, `certutil -hashfile`, `fc.exe`, `icacls` and `attrib` without a
  change, `ajv validate`, `cmake -S`, `Import-Module`, `uvx ruff check`, a few viewers, and a PowerShell table that only
  holds the path.
- The guards read more forms of a command: a text given to `watch`, the words and patches in a here-document, commands
  that Python or Node code starts, options that name the file to write, and curly quotes in PowerShell. The git guard
  also reads Git behind `timeout`, `xargs`, `cmd /c` and `bash -lc` (docs/lessons.md, "How a shell command is read").
- In Antigravity a commit message and the text of a pull request, issue or release are checked before they go out, as in
  Claude Code and Codex. The repository of the command's own folder counts (docs/lessons.md, "The git guard").
- A project's settings are saved only by the user on the project's page, like the answers to questions.
- The Dodd plugin is version 0.17.7.
