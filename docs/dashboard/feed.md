# Feed `/activity`

What changed, newest first, and who did it. It only reads.

- **A row** is time, type, one sentence, who, and a link to the record. A record that is gone has no link.
- **Repeats are one row** for six hours: "sync failed 41 times since 10:00: exit 1". Another error is a row of its own. Edits to one task within 15 minutes are one row.
- **Me** is only what you did in the dashboard. An agent's tool call is **Agent**, a job **Job**. What a script or the command line did has no name, because Dodd can't know.
- **Address:** `q`, `type` (`task`, `mission`, `roadmap`, `review`, `inbox`, `session`, `job`, `release`), `project`, `who` (`me`, `agent`, `job`), `since` (`24h`, `7d`, `30d`, `90d`), `limit` (up to 500).
- A source that can't be read is named above the rows, and the others stay.

## For programs

`GET /api/feed` takes the same filters, `before` (the `next` of the answer before) and `limit` (50, up to 100). It answers `{ rows, next, partial, unread }`.

A row is `{ id, at, type, title, detail, who, whoLabel, project, href, event, ref, change }`:

- `event` is `task.created`, `decision.withdrawn` and so on; from other stores `job.ran`, `job.degraded`, `job.skipped`, `job.failed`, `session.started`, `release.installed`. A task that is closed or opened again is `task.closed` or `task.reopened`.
- A round of questions that was asked, sent, replied to or withdrawn (`round.*`) has its title and a number, never an answer or a note.
- `ref` is the record's id in its store. `change` is `{ from, to }` for a status and `{ fields }` for an edit. Both are `null` when it isn't known: a row says less rather than guess.
- `title` is what the record is called now.
- Runs of a job are folded: `ran 284 times`, `failed 41 of 120 times`. The `id` of such a row stays while it grows.

The log is in `.dodd/activity/`, a file for each month. Job runs, sessions and releases are read from their own stores. Lines written by 0.65.0 and older say less (no dates of a due date, no difference between answered and withdrawn).
