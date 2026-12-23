---
type: Fixed
summary: "The Feed says what happened on a busy day: the same failure of a job is one row, sessions have their titles, records and states the names of their own pages, and a search shows that it is under way."
---

## What changed
- Runs of a job that failed with the same words are one row for each six hours ("failed 41 times since 10:00: exit 1"), which leads to the job. Another error is a row of its own. "41 of 120 times" says that there were other runs in between.
- A session has its title from the agent's files or from its own log, with a link. Sessions without a title are counted in one row; a search or "Type: Session" shows each.
- Missions, tasks and notes have the name that their own page shows, states their words ("On hold", "Waiting"). A comment is plain text, cut at a word with "…". New lines of the log are written so, too.
- The exact time of a row shows on hover and with the keyboard, and is read by a screen reader.
- With several projects chosen, sessions without a title are counted, too. A search finds a task by its number ("T-0001") also when it has a project key.
- "Searching…" stands beside the first day until the rows of a new search or filter are there.
- `GET /api/feed`: the same fields. `title` and `detail` hold the names and words above, a row can stand for several failures or sessions, and a session without a transcript has no `href` to one. The rules are in `docs/dashboard.md`.

## Upgrade steps
None.
