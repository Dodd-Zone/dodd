# Providers `/system?tab=providers`

**Providers** (`/system?tab=providers`): which agent tools Dodd reads, and from which homes. A home is the folder
where a tool keeps its data. Opening the page writes nothing; the owner adds, names and removes further homes here.

- **One group for each tool** (Claude Code, Codex, Antigravity) with its number of homes. The default home comes first, then
  the further ones in the order of `extraHomes` in `.dodd/machine.yaml` ([sessions.md](sessions.md)).
- **A home beside the list** (`?home=<id>`): its name, tool and folder (with Copy path where the folder is shown whole, from `~`),
  the sessions found, the last and the oldest one and what reads them. The oldest is the earliest time a session file was made or last
  changed, so a copied home keeps its dates only if the copy keeps the file times. A further home of Claude Code or Codex is renamed there with the Save bar, or
  removed with **Remove home**: the entry and its name go, no file of the home is touched. The default home has neither.
- **Add home**: a name, the tool (Claude Code or Codex) and the whole path of a folder of this computer (`~` for your home folder).
  Refused: a folder that is not there or can't be opened, a network share or device path, a folder that is already a home of the tool
  (also through a link), an eleventh further home, and a name that is empty, longer than 40 characters or taken. A folder without the
  tool's session folder is accepted and shown as such. A move is Remove, then Add.
- **Writes** go to `agentHomes.<tool>` in `.dodd/machine.yaml`: the path under `extraHomes`, its name under `names`; comments and
  everything else in the file stay byte for byte. Where that isn't certain, the change is refused with "Edit the file by hand" and
  nothing is written: a list or mapping between brackets or braces that would have to be written again, the whole file between braces, a
  comment behind the key of a block that would go. `POST /api/providers/homes` takes them only from the dashboard page (a same-origin browser
  request), with the revision of the file the page was read at: 409 when it has changed since. There is no write where the dashboard
  reads only its workspace's own sessions (staging, a shared workspace), or while the file can't be read.
- **Each row**: the name (yours, or "Default", or the last two parts of the folder, more where two would be the same), the folder, how many
  sessions were found, the last change of one, and the state. "Folder missing": it does not exist. "Not a session folder": it
  exists without the tool's session folder. "Can't be read": it is there and can't be listed, or it did not answer within 5 seconds,
  as a network folder that is gone. "Not used here": a default home that does not exist, which is no fault; one that a variable such
  as `CLAUDE_CONFIG_DIR` puts at another place is "Folder missing". The first three say under the folder what to do. A count that is
  not known is left out, never 0.
- **Each home is read by a process of its own** (`scripts/read-home.cjs`), so one that hangs holds up neither the other rows nor the
  dashboard. Four are read at a time. A row says "Checking" until its home has answered, or has had its 5 seconds.
- **Counts** are session files: folders are listed and no transcript is opened. Links inside the session folder are not followed; an
  alert names the home and how many it has.
- **Recently read**, under the homes: on which days which home got new sessions, the newest eight lines. A line has the home, its
  tool, how many new sessions there were on that day, and how long ago the last of them was made. A session counts on the day its file was
  made in that home, so a home that was copied or restored shows its sessions as new on that day. A home that can't be read has a line that
  says so, and one whose files don't say when they were made says "3 sessions with no known start"; these come first and are not among the eight.
  **Open Sessions** is the link of this section.
- **Alerts** above the list: `.dodd/machine.yaml` can't be read (the default homes still show), entries of the lists that were
  skipped (not an absolute path, a repeat, more than 10) and homes of which a part can't be read.
- **Folders are shown short**: `~/…` inside your home folder, from the workspace when it reads only homes of its own, else the last
  three parts. Full paths are never sent to the browser.
