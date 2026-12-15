# State outcomes

What a fresh clone of a workspace can read about settled questions, and what only a
private restore brings back.

Dodd keeps two kinds of record about the same effect:

- **Private state** (`.dodd/`, not in Git, carried by `state-backup`): pending
  questions, full receipts, the answers' free text, queues and before-images.
- **Shareable outcomes** (`content/outcomes/`, tracked in Git): one short, redacted
  record per effect that says what was decided, when, and for whom.

A clone sees the outcomes and none of the private state. A private restore brings back
the pending items and the receipts. Neither replaces the other: an outcome never
authorizes anything, and a receipt is never published.

## The contract

`@dodd/core-lib/outcomes` is the only writer of `content/outcomes/`. Each owning store
(decisions, knowledge updates, lessons) builds an outcome from its own durable effect and
publishes it; a store never writes the tracked file first, and a failed publish never
undoes the effect.

```
content/outcomes/<store>/<id>.md
```

| Field | Meaning |
| --- | --- |
| `schema` | `dodd.outcome/1` |
| `store` | `decision`, `knowledge` or `lesson`: the owning store |
| `id` | the owning store's own id, so a retry maps to the same file (letters, digits, `.` `_` `-`, up to 80) |
| `seq` | orders the states of one id; higher replaces lower |
| `effect` | one lowercase word: `answered`, `withdrawn`, `applied`, `rejected`, ... |
| `at` | ISO UTC time of the effect |
| `subject` | who or what it was about, up to 120 characters |
| `summary` | the result in one line, up to 240 characters |

Every value is JSON-quoted in the frontmatter, so the file is valid YAML and a one-line
body repeats the summary for readers.

Redaction and bounds are applied by the contract, not by each caller; callers also keep
their own text short, because tracked outcomes can be shared. `subject` and `summary` are
normalized (compatibility forms such as full-width characters are folded, invisible format
characters such as a zero-width space are removed), then masked: token shapes (JWT, GitHub,
Slack, AWS, Stripe, Google, OpenAI and Anthropic keys, private keys, Bearer and Basic
credentials), credential-named values (`password: x`, `the password is x`, `secret=x`),
addresses, the userinfo of a URL, absolute paths (drive, UNC, POSIX, `~`), any long opaque
run of letters and digits, this machine's home, account and host, and the terms of the
private leak denylist (`LEAK_SCAN_DENYLIST`, `LEAK_SCAN_DENYLIST_FILE`). Then the text is
cut at its limit. A free-text note, a question's context and any queue or receipt content
are not part of an outcome.

The file is named by the id in lower case, so ids that differ only by case cannot become two
files (the second is a conflict). Outcome files are small: a file over 4 KB, a link or a
folder where a file belongs is never read and reads as invalid.

### Publishing and retry

`publishOutcome(workspaceRoot, outcome)` never throws for file-system trouble and returns
one of:

| Status | Meaning |
| --- | --- |
| `created` | a new file; created with an exclusive hard link, so two processes cannot both win |
| `same` | the same bytes were already there: a retry writes nothing |
| `updated` | a higher `seq` replaced the file atomically |
| `conflict` | other bytes at the same or a higher `seq`, or a file that is not an outcome: left untouched |
| `unavailable` | no `content/` folder, or a link or file where a folder belongs: nothing written |
| `failed` | the file system refused, or the identity was busy for three seconds; the code is returned |

The owning store's writer lock serializes callers of one store, and replacements of one id
also take a short lock file, so racing writers end on the highest `seq`. Git keeps the history
of an `updated` file. A copy that a crash tore (on a file system without hard links) is
finished by the next publish when it is a prefix of its own text. Temp and lock files are
hidden (`.*.tmp`), a `content/outcomes/.gitignore` keeps them out of Git, and stale ones are
swept on the next publish.

**Pending outcomes.** When the file cannot be written yet (`unavailable` or `failed`) the
intent is kept as a private marker under `.dodd/outcomes-pending/<store>/` (backed up and
restored with the private state). `reconcileOutcomes(workspaceRoot)` publishes the pending
ones and clears the markers. Markers exist only for writes that were attempted, so it never
back-fills history. A checkout with no private state keeps no marker.

`readOutcome(workspaceRoot, store, id)` returns `absent`, `present` or `invalid`
(a file that is not an outcome of this schema).

## Where each store publishes

| Store | Effect | Identity | Status |
| --- | --- | --- | --- |
| `decision` | a question asked by a job or a session is answered or withdrawn (task questions already append to the task's notes) | the question id | published |
| `knowledge` | a proposed update (or a restore, which is a new proposal) is applied, or an interrupted related update is reconciled | the proposal id | published |
| `lesson` | a candidate is rejected | the private receipt id | published |

### Decisions

`publishDecisionOutcome` (`@dodd/tasks/decisions`) runs inside the decision writer lock
after the private answer or withdrawal is saved, for questions asked by a job or a
session. The sequence is the answer time, raised past an outcome that is already there with a later
one, so a re-answer replaces the file whatever the clock did and a retry leaves it alone.
A legacy withdrawal now also stores a `withdrawn` marker on the private question (older
readers ignore it), so a retry cannot publish it as an answer. Delivery (`markDelivered`, which `decision_get` also calls) publishes
the outcome again, which is the retry for a first attempt that could not write. Nothing is
back-filled: answers that were delivered before this release have no outcome (an answer saved
before it but delivered after gets one). A publish that is not `created`, `same` or `updated`
is recorded in the Activity log as `outcome.unpublished`. Withdrawing an
already-answered question changes no effect and publishes nothing.

### Knowledge updates

The project-context service publishes after the private receipt is written, from the single
and the related apply and from reconcile. The sequence is the apply time. There is no
reject effect: a proposal that is never applied simply stays in review, so it has no
outcome. Nothing is back-filled.

## Absent is not empty

A quiet queue and a queue that was never restored both return nothing. The inventory and
the readers now say which it is:

- `node ops/scripts/state-inventory.mjs [--ws <workspace>] [--json]` reports each state
  location as `present` (something in it) or `empty` (there, with nothing in it: an
  existing folder without files, a zero-byte file; a folder with more files than the 5000 it
  counts is `present` and the report says `truncated`), and lists in `absent` the top-level
  locations that every install writes as soon as it runs (`jobs`, `lessons`, `tasks`,
  `decisions`, `migrations.json`) that are not there at all. Planned and optional locations
  are not listed: they are absent on a healthy install. The state folder itself is `absent`,
  `empty` (also when it holds only empty entries) or
  `present`. It also counts the tracked outcomes per store: the state comes from the
  folder's listing (`absent` when it is missing, `invalid` when a file or link sits where the
  folder belongs, `empty` when it holds no `.md` file, otherwise `present`), with the number
  of files, of well-formed outcomes, of files that are not, and of files it did not read
  (at most 2000 are read per store, so a large store never hides the next one; the report says
  `truncated`). A fresh clone therefore shows outcomes present and the private state absent.
- `decisionQueueState(stateDir)` (`@dodd/tasks`) and `updateQueueState()` (the
  project-context service) return `absent`, `empty` or `present` for the decision and
  knowledge-update queues. `listDecisions` and the update lists keep returning an empty
  list for all three; ask these when "nothing pending" must not be confused with "nothing
  restored".
- `folderState(path, accept?)` (`@dodd/core-lib/state-layout`) is the shared check. A file,
  a link or anything else where a folder belongs is `invalid`, never `empty`; a link is never
  followed. `accept` limits which names count, so a queue's lock file does not make it
  present. `fileState(path)` does the same for a file (zero bytes is `empty`).
- `state-inventory --reconcile` publishes the outcomes whose tracked file could not be written
  when their effect happened (see "Pending outcomes"); the report shows how many are waiting.

## Acceptance

`apps/control-plane/scripts/state-outcomes.acceptance.selftest.ts` runs the whole story in a
disposable git workspace, through the real dashboard routes (ask, answer, withdraw, knowledge
propose and apply), a real `git clone` and the real `state-backup` and `state-inventory`
commands:

1. Asking a question leaves nothing tracked. Answering job and session questions, withdrawing
   one, a free-text answer, a question that holds an address and a path, and applying a
   knowledge update whose reason holds a path and an address, and rejecting a lesson candidate
   whose title holds a token, leave exactly seven outcomes, each under 900 bytes. None holds
   the answer's note, the question's context, the free-text words, the lesson's title, an
   address, a path or a token, and no temp or lock file is left in the folder.
2. Repeating the answer and the apply adds no outcome and rewrites none.
3. A fresh clone sees the seven outcomes and no private state: the state folder is `absent`,
   the decision queue is `absent` (not `empty`), the tracked outcomes are `present`.
4. A private backup restored into the clone brings back the answered question with its
   context and the knowledge update's full receipt; the inventory then reports the private
   state as present and the outcomes unchanged.
5. Delivering the answer in the clone republishes the same bytes: `git status` stays clean.

It does not cover a real browser or any harness host.

## Lessons

`rejectCandidate` keeps a private receipt (a random id and the decision time) under the queue
lock, so a retry is safe. `rejectionOutcomeOf(ws, cid)` (`@dodd/lessons`) turns a rejected row
with a receipt into the outcome input (identity: the receipt id, sequence: the decision time, the
a short hash of the candidate's id, because the id of a scanned candidate holds its source path, and not its title), and the CLI and the dashboard route publish it with `publishOutcome`
after the private rejection returns. `@dodd/lessons` does not import the contract, so the plugin
hooks still load it with no build step.

There is one publisher for every file system. An earlier prototype pinned directory handles
through a Windows-only helper; it is not used. The contract creates the file with a hard link
and falls back to an exclusive copy where links are refused (a network share, a mount of another
file system), and it never follows a link at `content/outcomes`. What it does not defend against
is in "Limits".

Only a rejection produces a lesson outcome: accepting or merging a candidate already changes a
lesson file, which is its own tracked record.

Crash safety: the private rejection is durable before anything is published. A process that dies
between the two leaves a receipt with no tracked outcome; repeating `lessons.mjs reject <cid>`
(or the dashboard's reject call) publishes it with the same id. Concurrent rejections of one
candidate publish one file. Rejections made before receipts existed have no outcome.

## Host evidence

The outcomes do not depend on a harness hook: they are written by the dashboard, the MCP
server and the job runner. What this package does not show is that Claude Code, Codex and
Antigravity each deliver real compaction and session events to the checkpoint hooks; that
is a separate acceptance (`session-logging` slices 5 to 7) and needs events from the real
hosts, not simulated payloads. The outcomes tests above run on Node alone.

## Limits

- Effects settled before this release have no outcome. Nothing is back-filled: a bulk back-fill of history needs its own reviewed design.
- A tracked outcome is a claim about a past effect, not a permission. Current policy and
  approval state authorize actions.
- Publishing writes into the workspace tree through the same file system as any content
  file. It refuses a linked `content/outcomes` (or store) folder, but it does not hold a
  directory in place during the create: a local process able to swap a parent folder at
  the instant of the call is outside what it defends against.
- macOS is unverified; Windows and Linux/WSL run the same Node code.
