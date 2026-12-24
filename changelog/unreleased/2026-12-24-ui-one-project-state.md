---
type: Fixed
summary: "The Overview, the Projects list and a project's page say the same state and the same numbers for a project."
---

## What changed

- **One state and one number for a project.** The Overview, the Projects list and the project's page work them out in one place. On the
  Overview a number that misses something now has its "+", and the last activity counts missions and sessions, as in the list.
- **A damaged file concerns only its own project.** A task, a question or a session log that can't be read no longer makes other projects
  "Unknown" or adds a "+" to their numbers. Only a file that can't say whose it is, a roadmap's or a
  knowledge update's still concerns every project.
- **Numbers of tasks say "at least" too.** While a task file of a project can't be read, the Projects list shows "9+" and a dash in place of
  a 0, as the project's page does.
- **A question of a task whose file can't be read** isn't missed any more: its project says "1+", or a dash in place of a 0.
- **A project's page names a session log that can't be read** when it makes the project "Unknown".
- **An open project's page follows its missions.** A mission that is changed elsewhere shows by itself, as a task did.
- Projects opens while the missions folder can't be read, and names the folder.

## Upgrade steps

None.
