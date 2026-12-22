---
type: Fixed
summary: "Dates written at night, continued — a lesson candidate, an exported lesson, a new session folder and a job's default date now use this machine's local day."
---

## What changed
The remaining places that took the day from the UTC time now take it from this
machine's clock, so between midnight and the UTC offset they no longer show the
day before (or, west of UTC, the day after). Existing queue entries and session
folders stay as they are. Dates that a YAML file holds are read as written.
