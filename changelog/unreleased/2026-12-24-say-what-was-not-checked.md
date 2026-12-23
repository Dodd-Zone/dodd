---
type: Fixed
summary: "What couldn't be checked is said: local changes of an install, session logs, task files, questions, and the days in Review."
---

## What changed
- System > Versions and updates no longer calls a checkout "Up to date" when `git status` failed or took more than 5 seconds. Its row says "Not known", and the page names the checkout.
- The session brief names what couldn't be checked: "sessions" and "releases" when their check fails, and session logs that can't be read (the first three, and how many more). It no longer says that every session has its place when nobody could look. A session reader that only ran into its short time limit is not named.
- A resume command is off as soon as the session's folder is gone.
- The list over all agents (`GET /api/sessions/list`) names a task file that can't be read.
- `GET /api/decisions` names questions whose files can't be read in `not_read`.
- The days in Review's revision details are those of the workspace's time zone, not of UTC.
