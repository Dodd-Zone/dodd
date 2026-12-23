---
type: Added
summary: "An agent can file a feedback report (`feedback_report`). It waits in Review, where you keep or reject it; nothing is sent."
---

## What changed
- A report from an agent stands in the list of Review and counts as waiting. Its panel shows the whole text as it was written, the page, the address and the technical details.
- Keep leaves the report in your workspace, in `.dodd/feedback/`, and in the history. Nothing is sent.
- Reject deletes the report for good. The Feed then says when a report was rejected, not which one or what it said.
- A report that can't be read is named above the list, and everything else stays.
