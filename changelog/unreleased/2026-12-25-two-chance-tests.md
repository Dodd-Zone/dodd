---
type: Fixed
summary: "Two browser tests no longer fail by chance: a capture saved twice, and a press on a link in a project's report."
---

## What changed

- `capture.drafts`: the answer to the save is held until the second press is made, not for a fixed 0.7 s. It also checks that the second press sent nothing.
- `own.links-real`: the press on "Missions by address" allows what the other presses in a report's frame allow, one press that the page got in place of the report. It says so in the log and stays red for any other loss.
- Only tests; nothing changes for a user.
