---
type: Fixed
summary: "Edited ideas are no longer proposed twice — Proposals intake recognises an idea after its text is edited in the session log."
---

## What changed
- `proposals.mjs intake` (the `proposals-intake` job) knew an idea by a hash of its whole draft, so editing the idea's text in an interaction log or report made a new item, including for ideas already done or rejected. An idea is now known by its source and title (case, punctuation and spacing ignored). A match with an existing item of any status counts as a mention in the run's totals and never creates, reopens or revises an item; the item keeps its status and first wording.
- Two different ideas under the same title in one source stay two items, in either order: each existing item answers for one draft per run, unchanged drafts claim their items first, and neither is labelled a revision of the other.
- Titles are compared after Unicode normalization (NFC), so the same title typed in another form is the same idea.
- The same idea in a different source is unchanged: a separate item with a possible-duplicate hint.
- The lesson-candidate queue is unchanged: an edited candidate stays a reviewable revision, admitted within the weekly budget.
- Duplicates an earlier intake already queued are left as they are; reject or merge them on the Proposals page.

## Upgrade steps
- **Optional:** reject or merge old duplicates of a decided idea on the Proposals page.
- **Verify:** `node packages/lessons/src/intake-integrity.selftest.mjs` passes.
