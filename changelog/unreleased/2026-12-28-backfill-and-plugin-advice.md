---
type: Fixed
summary: "A repeated backfill of ideas from older summaries no longer loses a new point, and dodd doctor says where to run the update of a project's plugin and when none is needed."
---

## What changed

- `proposals.mjs intake --backfill`: when a first run could not read every summary and one then got a new point above an old one with the same title, the next run counted the new point as a mention and lost it. It is added now, as it already was for session logs.
- `dodd doctor`, **dodd plugin version**: for a plugin installed for a project, the advice names the folder to run `claude plugin update` in. In another folder the command can update another project's entry and still say that it worked.
- The same line no longer says that a plugin update is the only way when Claude Code's marketplace `dodd` is this core's own folder: Claude Code reads the plugin there, so a new session or `/reload-plugins` is enough. It is a note then, not a warning. The command stays for an older Claude Code that uses a copy.
