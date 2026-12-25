# Providers `/system?tab=providers`

Which agent tools Dodd reads, and from which **homes**. A home is the folder where a tool keeps its data. Add one when you use a tool with a second profile, or its sessions don't show in Dodd.

- **Add home:** a name, the tool (Claude Code or Codex) and the folder. Up to ten more per tool. Network shares are refused. To move one, remove it and add it again.
- **Remove home** takes out the entry; no file of the home is touched. The default home stays.
- **State of a home:** *Folder missing*; *Not a session folder* (without the tool's session folder); *Can't be read* (also when it doesn't answer within 5 seconds); *Not used here* (a default home that doesn't exist: no fault).
- **Numbers** are session files; no transcript is opened, and links inside are not followed. **Recently read** counts a session on the day its file was made in that home, so a copied home shows old sessions as new.

It writes `agentHomes.<tool>` (`extraHomes`, `names`) in `.dodd/machine.yaml` and keeps the rest of the file. Where it can't be sure of that, it refuses with "Edit the file by hand". `POST /api/providers/homes` takes it only from the dashboard's page, with the
file's revision (409 when it changed). A staging copy and a shared workspace read only their own sessions, so nothing can be added there. Full paths are not sent to the browser.
