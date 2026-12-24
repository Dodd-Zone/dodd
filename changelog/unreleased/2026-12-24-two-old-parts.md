---
type: Changed
summary: "The card of a link in an open Library document, and Refresh on a project's Overview, look and speak like the rest of the dashboard."
---

## What changed
- The card that a link to another document shows says its kind, its state and its day as that document's own header does: a task is "Doing" or "Overdue", and no longer the word of its file.
- When the feed values of a project can't be refreshed, the message says what could not be refreshed and why, and has **Retry**. `POST /api/projects/<KEY>/feeds` names the feeds in `error` as "btc (http-500) gave no value."
