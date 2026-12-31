---
type: Fixed
summary: "Taking an update back is safer for your own files — a file that you shortened meanwhile is copied first, a second try finishes, and no advice adds a file to Git that you keep out of it."
---

## What changed

- A single checkout: when an update was stopped while Git wrote the files, the way back took each file that holds only the beginning of the new version for a torn one. It can also be yours. It is copied to `.dodd/updates/kept/` in the workspace first, and the last line says so.
- When the way back was itself stopped, and you had a `.claude/rules/dodd-core.md` of your own, the next try no longer ends with "changed since the run, left alone".
- When Git ignores your own rules file, the update no longer advises `git add -f` for it. It says where the file is now, and how it stays in Git if it was there before.
