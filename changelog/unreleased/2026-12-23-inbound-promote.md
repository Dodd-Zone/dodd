---
type: Added
summary: "For people who build on Dodd: `POST /api/inbound/promote` makes a task from an Inbound item. The page has no button for it yet."
---

## What changed
One item gives one task, also with two clicks at once: the task's `source` names the item and is the
only record. Every row of the Inbound read names its task. The item's text goes into the notes as a
quote, its address into `links` when it is http or https without a sign-in. A source that can't be
read is named and nothing is made. The Inbound page is unchanged. Nothing to do on upgrade; an older
Dodd shows such a task as any other.
