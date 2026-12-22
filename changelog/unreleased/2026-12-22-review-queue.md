---
type: Added
summary: "One list of what waits for you — `GET /api/review/queue` gives questions, lesson candidates, lesson changes, knowledge updates, activation, ideas and Inbound requests together, for the next Review page."
---

## What changed
The new route reads every store that can wait for a decision and gives one list,
oldest first: what is asked, who asked, the project, what the main choice does, and
the existing calls that decide it, each bound to the state it shows. It only reads.
Candidates over the weekly limit, the owner's actions of roadmaps and the paused
notices are given beside the list and are not counted. A store that can't be read is
named, and so are damaged records and undecided knowledge updates whose file was moved
or whose project was renamed or removed; the count is then "at least".

No page uses it yet; today's Review page, its count and its address stay as they are.
A question file that holds JSON but no question is now left out of every list of
questions, where it could break the whole list before.
