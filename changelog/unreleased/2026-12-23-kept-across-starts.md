---
type: Changed
summary: "A start opens only the documents that changed — what the lists need of each one is kept in `.dodd/cache/kept/`."
---

## What changed
- The Library's and the reports' header, title and first paragraph of each document are kept across starts. Every file's dates, size and number are still read at each start, so a changed, new, deleted or renamed file shows as before. Any doubt about the kept file and everything is read.
- After the dashboard answers, it reads the documents ahead in small portions.
- A staging copy leaves `.dodd/cache/kept/` out.
- A roadmap sync reads each task from its file before it writes a status into a step.
- A refused `dodd start` also prints no command for a path with curly quotes, or with a backslash that would take the closing quote or be read as an escape; and the self-test of the frame hook waits longer for closed responses.
