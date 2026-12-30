---
type: Security
summary: "On Windows, the programs that Dodd starts by name, such as git and gh, always come from `PATH` and never from the folder that Dodd is working in."
---

## What changed

- Windows looks for a program in the current folder before `PATH`. Dodd now switches that off for what it starts: git, gh, pnpm, the agents, its own scripts, the updater and the git guard in an agent's session.
- The `exec.command` of a job counts the same way on every system: a name comes from `PATH`, a path such as `./tool` from the folder that the job starts in.
- A command that you type yourself, a pack's service, tool or launcher, and what a job's command starts in turn find their programs as before. A value of your own for the Windows variable `NoDefaultCurrentDirectoryInExePath` stays.
- System > Versions and updates says why the origin of the installed release was not checked: it came from files on this computer, `gh` could not check it, or GitHub answered in a form that this version does not know.

## Upgrade steps

- **Verify:** only if you have a job of your own whose `exec.command` is a program that lies in the job's folder, on Windows: write `./name` instead of `name`.
