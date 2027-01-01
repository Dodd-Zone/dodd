# What Git carries, and what only a backup brings back

| | Where | What |
| --- | --- | --- |
| **Private state** | `.dodd/`, not in Git, in `state-backup` | Open questions, full receipts, free text of answers, queues |
| **Outcomes** | `content/outcomes/<store>/<id>.md`, in Git | One short record per decision: what, when, for whom |

A fresh clone has the outcomes and none of the private state. An outcome is a record of the past: it never permits anything.

| Store | Written when | Id |
| --- | --- | --- |
| `decision` | A question of a job or session is answered or withdrawn (an answer to a task's question is a comment on the task) | The question's |
| `knowledge` | A proposed change to project knowledge is applied or repaired | The proposal's |
| `lesson` | A lesson candidate is rejected (an accepted one already changes a lesson file) | The private receipt's |

Nothing is written for decisions from before the feature existed.

## The record

`@dodd/core-lib/outcomes` is the only writer. Fields: `schema` (`dodd.outcome/1`), `store`, `id` (up to 80 characters), `seq` (a higher one replaces a lower one), `effect`
(one word: `answered`, `withdrawn`, `applied`, `rejected`), `at`, `subject` (up to 120), `summary` (up to 240). A file over 4 KB, a link or a folder in its place is not read.

**The writer masks,** so no caller can forget it: keys and tokens, values named like a credential, addresses, absolute paths, long opaque strings, this computer's name and account, and
the words of the private list (`LEAK_SCAN_DENYLIST`). Notes, contexts and receipts never go in.

**Order:** the private store saves first, then publishes. A failed publish never undoes the decision. `publishOutcome` returns `created`, `same`, `updated`, `conflict` (other
content under the same id: left alone), `unavailable` or `failed`. The last two leave a marker in `.dodd/outcomes-pending/`; `state-inventory.mjs --reconcile` publishes
those later.

## Absent is not empty

"Nothing waits" and "the queue was never restored" look the same in a list. To tell them apart:

- `node ops/scripts/state-inventory.mjs [--json]` names each place as `present`, `empty` or `absent`, and counts the outcomes.
- In code: `decisionQueueState(stateDir)`, `updateQueueState()`, and `folderState` / `fileState` of `@dodd/core-lib/state-layout`. The list functions return an empty list in every case.

## Limits

- A local program that swaps a parent folder in the instant of the write is not defended against.
- Test: `apps/control-plane/scripts/state-outcomes.acceptance.selftest.ts` (ask, answer, clone, restore). It uses no browser and no agent.
