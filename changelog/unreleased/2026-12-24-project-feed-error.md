---
type: Changed
summary: "A project app that reads a feed is told when the last request failed."
---

## What changed
- **For people who build a project app:** `project.feed.read` answers `{ state: "error", reason }` when the feed's last request failed. Up to 0.65.0 it answered `pending`, as for a feed that was never fetched. An app that treats every state but `ok` as "no value yet" goes on working; one that waits while the state is `pending` should also handle `error`. See the table of actions in `docs/project-hub.md`.
