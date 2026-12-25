---
type: Fixed
summary: "Versions says \"Up to date\" only when it knows — a check that failed, never ran or is older than the installed release says \"Not known\", with \"Check now\"."
---

## What changed
- System > Versions and updates: what no release check answers for is "Not known", with the reason and **Check now**. It no longer
  says "On", "Check failed" or "Not checked yet" as a state. While a check runs a row says "Checking";
  after a failed one it is not "Up to date".
- After an update from the page a release check is asked for. A check that is older than the installed release no longer names an
  older release as the newest.
- A checkout on a tag that is not on `main` says so.
- The updater: a failed `git status` in a checkout stops the update and says why, where it was read as "no changes".
- Update on a pack's row: a program from another pack or from the core is not in its way, `{ "only": null }` is refused, and only a
  plan for that pack is started. The question no longer speaks of a migration.
- A look at what an update would do that takes more than 60 seconds says so.
- Release checks: a pack is judged by its installed folder, is named once, and a pack that is turned off by the id in its naming file
  stays left out.
