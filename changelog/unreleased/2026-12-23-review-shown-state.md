---
type: Changed
summary: "A decision in Review applies to the item as it was shown — when a question, lesson candidate or idea changed or was decided meanwhile, the route says which and writes nothing."
---

## What changed
The calls that `GET /api/review/queue` gives now carry the digest of the item they
decide: `expected` for lesson candidates and ideas, `expectedInto` for what one is
merged into, `expectedText` for the previewed text of an issue, and `shown` for
questions. The routes compare it with the stored item in the lock of the write. Without
these fields they work as before.

Every route the list names answers a refused click with 409 and a `reason`: `changed`, or
`decided` with `at`, the time of the decision when the store keeps one.

The list itself says more. A candidate that would go to every session, or guard tool
calls, says so and needs a yes that it was read. A merge names its target. An issue is
posted only as it was previewed, and "Post anyway" is an action of its own. Text from
agents can't look like one of Dodd's buttons, "asked by" shows no path and links only a
job that exists, and damaged project settings are named.

In `@dodd/lessons`, `proposalToTask` also takes a function that makes the task from the
stored idea.
