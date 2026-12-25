---
type: Added
summary: "A project's own page can be made anew with Refresh: project.yaml names the script, and you approve it once."
---

## What changed
- A page in `ui.nav[]` of `project.yaml` can name the script that makes it: `renew: { run: ops/pages/build.mjs, args: [pulls] }`. A page without it works as before.
- Over such a page stands when it was last renewed, with **Refresh**. The new page shows without loading the tab again. When the script fails, the old page stays, with one sentence that says why and what the script printed.
- The script runs only after you have approved it in Review, and again after each change to it, to its arguments or to the files it uses. These files are named under `files`; npm packages can't be used.
- The project's Settings have **Own pages**: "Only on refresh" or "Never" for each such page, for this computer.
- A run ends after two minutes, with everything it started.

## Upgrade steps
- **Before:** update Dodd on all computers that share a workspace before you add `renew` to a `project.yaml`: an older Dodd takes a file with `renew` for not valid and hides the project's own tabs.
- **Optional:** add `renew` to a page that a script makes, then approve the script in Review (`docs/project-hub.md`, "Pages that Dodd renews").
