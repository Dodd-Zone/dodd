---
type: Added
summary: "One waiting item in full — `GET /api/review/item` gives its whole text, what it rests on, its revision details and what it can be merged into, for the next Review page."
---

## What changed
The new route takes the id of an item of `GET /api/review/queue` and only reads. A lesson
candidate shows the whole lesson that Accept writes, with its triggers, and a knowledge
update the change in each of its files. An item that was decided says so, with the time, and an id nobody knows is told apart from a store that
can't be read.

The list gives three more fields: `suggested`, the stored advice of the monthly review,
with the fields of the draft it changes; `risk` on each action; and `reach.prompts`, the
words of a candidate's prompt trigger that nearly every message has. Accept then needs a yes that it was read.

`decision_ask`, `POST /api/decisions` and `askDecision` take optional `references` (paths,
kept as text) and `sessions` (session ids), at most 10 each. Questions without them are
stored as before, and an older Dodd ignores the fields.

`dodd open --path` accepts an address with two values in its query, and a `:` there, as in
`/review?item=question:<id>`.

No page uses the new route or fields yet.
