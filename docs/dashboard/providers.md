# Providers `/system?tab=providers`

**Providers** (`/system?tab=providers`): which agent tools Dodd reads, and from which homes. A home is the folder
where a tool keeps its data. The page only reads, and opening it writes nothing.

- **One group for each tool** (Claude Code, Codex, Antigravity) with its number of homes. The default home comes first, then
  the further ones in the order of `extraHomes` in `.dodd/machine.yaml` ([sessions.md](sessions.md)).
- **Each row**: the name ("Default", or the last two parts of the folder, more where two would be the same), the folder, how many
  sessions were found, the last change of one, and the state. "Folder missing": it does not exist. "Not a session folder": it
  exists without the tool's session folder. "Can't be read": it is there and can't be listed, or it did not answer within 5 seconds,
  as a network folder that is gone. "Not used here": a default home that does not exist, which is no fault; one that a variable such
  as `CLAUDE_CONFIG_DIR` puts at another place is "Folder missing". The first three say under the folder what to do. A count that is
  not known is left out, never 0.
- **Each home is read by a process of its own** (`scripts/read-home.cjs`), so one that hangs holds up neither the other rows nor the
  dashboard. Four are read at a time. A row says "Checking" until its home has answered, or has had its 5 seconds.
- **Counts** are session files: folders are listed and no transcript is opened.
- **Alerts** above the list: `.dodd/machine.yaml` can't be read (the default homes still show), entries of the lists that were
  skipped (not an absolute path, a repeat, more than 10) and homes of which a part can't be read.
- **Folders are shown short**: `~/…` inside your home folder, from the workspace when it reads only homes of its own, else the last
  three parts. Full paths never reach the browser.
