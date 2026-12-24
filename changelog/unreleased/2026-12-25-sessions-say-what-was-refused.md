---
type: Fixed
summary: "An open session says which tool calls were refused, and a slow session folder no longer reads as damaged"
---

## What changed

- An open session: a command that a hook stopped, and a call or a patch that Codex refused, are "Refused". Before, they counted as failed, or even as done. Where every call was refused, the line says "Tried 2 tools", not "Ran 2 tools".
- An open session whose folder is slow says so at once when you open it again. Before, each try waited 20 seconds.
- Feed: a session folder that is only slow reads "Reading the sessions of Claude Code takes too long", not "can't be read".
- Sessions: **Retry** of a stopped search ends when Dodd isn't answering, and it is gone where a press can't help.
- Feed: a long title in capitals no longer pushes what happened out of the row on a phone.
- With a screen reader, the transcript of an open session has a name of its own, "Transcript of" and the title.
