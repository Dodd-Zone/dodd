---
type: Changed
summary: "The ideas of sessions are decided on Review alone: History can mark a sent one as done, and the Proposals page is gone."
---

## What changed
- **Mark as done** in Review's History closes an idea that became an issue or a task, with a note where it was built. If the idea changed or was closed elsewhere while it was open, nothing is written, and what you typed can still be read. The issue or the task itself stays as it is.
- The new filter **Outcome** in History finds what is still open: "Sent as an issue" and "Made a task".
- An idea whose issue was posted without an answer from GitHub can be posted again from Review, after a warning that the issue may exist already and a link to the issues.
- `/library/proposals` is gone and answers "not found"; an old link to an idea at `/review/proposal/<id>` opens it on Review. Editing an idea's title and summary before it is sent, and the filters by layer, suggestion and source, went with the page.
- `POST /api/proposals` with `action: "done"` takes `expectedSent`, the digest of the sent idea that was shown (`docs/lessons.md`, "A decision applies to what was shown"). Its `preview` names an earlier attempt without an answer as `earlier`.
