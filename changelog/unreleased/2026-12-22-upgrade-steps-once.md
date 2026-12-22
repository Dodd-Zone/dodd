---
type: Fixed
summary: "Clearer upgrade steps and plugin update advice — A release lists a repeated upgrade step once, and doctor says what a plugin update really brings."
---

## What changed
- `release.mjs --prepare` writes an upgrade step that several fragments repeat word for word only once.
- The doctor warning for an outdated `dodd` plugin and `docs/maintenance.md` said that hook fixes need `claude plugin update`. The hook code runs from the core. The update brings changed skills, agents and hook registrations.
- The 0.64.1 upgrade steps in `changelog/0.64.1.md` match the corrected release page. The file also names what can happen when you go back to 0.64.0 and update again.
