---
type: Added
summary: "Reset times in the status line — Dodd's short status line shows the time left on the 5-hour and 7-day limits."
---

## What changed
`ops/scripts/statusline.mjs` reads `rate_limits.*.resets_at` (Unix epoch seconds) and prints, for
example, `5h:42% (1h 20m) 7d:63% (3d 4h)`. A window whose reset time has passed is left out instead of
showing the old percentage. A reset time that is missing, not a number, or further off than the window
is long shows the percentage alone. `state/rate-limits.json` and `--wrap` output are unchanged.
