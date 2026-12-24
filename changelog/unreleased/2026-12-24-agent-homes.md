---
type: Added
summary: "Agent homes on System > Providers — add, name and remove the folders where Claude Code and Codex keep their sessions."
---

## What changed

- System > Providers has **Add home**, and each home opens beside the list: its name, folder, sessions and a **Remove home** button. Removing takes the entry out; no file of the home is touched.
- Names are saved in `agentHomes.<tool>.names` of the private `.dodd/machine.yaml`. The folders stay plain paths under `extraHomes`, so nothing is migrated and an older Dodd reads the same homes.
- New route `POST /api/providers/homes`, only from the dashboard page. A dashboard that reads only its workspace's own sessions (staging, a shared workspace) changes nothing.
