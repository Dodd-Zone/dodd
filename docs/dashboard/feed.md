# Feed `/activity`

**Feed** (`/activity`, Activity's second tab, on the page kit): what changed, newest first, and who did it. It only reads.
The rows stand under their day (Today, Yesterday, "19 Dec", in the workspace's time zone). A row is the clock time, the
type, one sentence and who (Me, Agent, Job, or the name the record has); all of it is one link to the record. A failed job
run has a red cross and the word "failed". The mouse on the time, or the keyboard on the row, shows the exact time, which
is also the description of the row's link.
- What comes again and again is one row for each six hours of the clock (the rules are under "Rows" below):
  "sync failed 41 times since 10:00: exit 1", "sync ran 284 times since 10:00", "12 sessions started in owner/repo since 10:00".
  Several failures lead to the job, one alone to its run. Sessions without a title have no page to lead to.
  A search, or "Type: Session", shows each session.
- The sentence follows the row's `event`, so it doesn't change with what became of the record later. An event this version
  doesn't know shows the entry's title.
- A task has its project key and a mission, a task and a note the title that their own pages show now; one that is gone keeps the
  name its line has. A state is the word of the settings or, for a mission, its id as words ("moved to On hold").
- A sentence has two lines. A long title is shortened ("…"), so that what happened after it stays in view: most on a phone and in a project's
  "Recent activity", less in a list up to 960px. A wider list shows the whole title, over up to four lines. The row holds all of it for a screen
  reader, and a row without a link shows all of it.
- A due date says where it went: "due date moved to 24 Dec", "set to" where there was none, "removed", and what else was changed after it. Lines of
  0.65.0 and older have no dates and say "changed: due date".
- A release has the name that the page Versions uses: "Dodd core 0.61.0 installed".
- A record that is gone has no link, nor has a row whose note's file name belongs to a newer note. A note that left the
  Inbox leads to its place there (`/inbox?status=processed|archived&note=`). Every link stays on this dashboard.
- `?q=` (the search: what a row says, the number of its record and the full name of who did it), `?type=` (task, mission, roadmap, review, inbox, session, job, release; several with commas),
  `?project=` (keys; `none` is "No project") and `?who=me|agent|job` are the toolbar. Clear takes them away.
- `?limit=` is what **Show more** raises, by 50 up to 500. After that the page says to search or filter for older events.
- `?since=24h|7d|30d|90d` has no control. The page says the range ("The last 7 days"), with a Clear of its own.
- `?days=` and `?area=`, the names of v0.50 to v0.60, move to `?since=` and `?type=` (`decision` is `review` now).
- The server filters, so a new choice is read again. The rows from before stay until then, and "Searching…" stands beside the
  first day; without an answer they stay, with Retry. The number in the toolbar
  is the number of rows on the page: "50+" when there are more events, "12" when a search or a filter shows all it finds, and "120 of 120" when
  every event is on the page. A phone shows it under the open filters, as on every list. A source that can't be read (damaged, or not allowed) is
  named above the rows, and the others stay; a missing one is empty.
- New lines of the activity log and installed updates appear by themselves (`GET /api/feed/events`), job runs and sessions with the next
  read. They don't move the row under the pointer or with the focus, or what is being read further down.
- An empty "Who: Me" says that there are no events by you, and since when Dodd records who did something.
- What can't be read of an agent's folders (one of several, a project's folder, a damaged file) is said above the rows, and the other
  sessions stay. A further folder that is only missing is named on the Sessions page, not here.

**The feed's read** (`GET /api/feed`, for the Overview and a project's page; Feed calls
its loader): `?type=` (task, mission, roadmap, review, inbox, session, job, release), `?project=` (keys; `none` is a row
without one), `?who=me|agent|job`, `?since=24h|7d|30d|90d`, `?q=`, `?before=` (the `next` of the page before) and
`?limit=` (50, at most 100; the page's own loader takes 500). It answers `{rows, next, partial, unread}`; a row is
`{id, at, type, title, detail, who, whoLabel, project, href, event, ref, change}`, and its `id` is the same at the next
load. A store that can't be read is named in `unread`.

- **What happened.** `event` is the log line's kind (`task.created`, `decision.withdrawn`), and for what is read from
  other stores `job.ran`, `job.degraded`, `job.skipped`, `job.failed`, `session.started` or `release.installed`. A
  change of a task's status into a closed one is `task.closed`, out of one `task.reopened`. `ref` is the record, as its
  store names it, or `null` (also for several sessions). `change` is `{from, to}` for a status (its ids; `detail` has the words: "Doing -> On hold"), `{fields}` for an edit (with `due: {from, to}`, two dates or `null`, when a task's due date moved; a note's: `name`, `title`,
  `text`, `property:<name>`), else `null`. A job's error keeps only the last name of each path.
- **Only what is known.** A row says less rather than guess. The log's lines store what tells: the categories of a
  task's two statuses, and the note's `captured` time. A note's row has a `ref` only while the note of that name has
  that time, and an `href` only while that note is still in the inbox. For lines of 0.65.0 and older:
  - `decision.answered` was also written for a withdrawal. The stored question tells which; a question that is gone or
    now says something else gives `decision.closed`, which claims neither.
  - `job.enabled` was also written for switching off. A title ending in "switched off" is `job.disabled`.
  - `task.status` is `task.closed` or `task.reopened` only when both statuses are still in the settings.
  - Of a note's lines only `inbox.captured` can be matched, by its own time (same second). The others have no `ref`
    and no `href`, and a rename leaves `change` `null`.
- **Who.** `me` is only what the dashboard's own page sent: such a line carries `via: "page"`. An MCP tool call is
  `agent`, a job's run or script is `job`. A script, the command line, a call of the API without the page, an
  installed update and every line written before this can't show it are `null`. That goes for older answers, too: their
  line says "dashboard" for the page and for a script that called the same address, and the question doesn't say who.
- **What is recorded** in `.dodd/activity/`, beside what was there: a decision made on a Review page (`review.*`), a
  feedback report that was kept or rejected (`feedback.*`, without a word of it, and of a rejected one without its id), a
  question that was withdrawn (`decision.withdrawn`), a round of questions that was asked, sent, replied to or withdrawn
  (`round.*`, with its title and a number, never an answer), a job switched off (`job.disabled`; an older Dodd shows both
  as plain lines) and a roadmap step that changed its status (`roadmap.step`). Job runs,
  agents' sessions and installed releases are read from the stores that keep them.
- **Names.** `title` is what the record is called now: "ATLAS-7 Its title" for a task, the title of a mission or a note.
  A record that is gone keeps the log's. A comment is plain words without markdown's marks, cut at a word with "…" (a long
  address inside it); one that an older version cut at 140 characters gets the sign, too. What stood in backticks stays as it was written. One that is only a picture says its
  description, or "a picture". `?q=` finds a task, a mission and a session also by their id ("T-0001").
- **Titles of sessions.** Those of the Sessions list, letter for letter, up to 200 characters; else from the session's own log. `href` is the session's page, without a transcript the page of its log in the Library,
  and `null` without both.
- **Rows.** A burst of edits to one task is one row (15 minutes from the first). Three things fold by six hours of the
  clock (UTC). Such a row stands at the time of its last event, its `detail` begins with "since 10:00", and its `id` stays
  while it grows (of sessions from the second on: one alone is its own row). It counts its whole span, also what lies before the range that was asked for.
  - Clean scheduled runs of a job: `ran 284 times`.
  - Runs of a job that failed, were skipped, or ran with a result to check ("ran, check the result"), each with the same first line of the error as it is
    stored, word for word: `failed 41 times`, `since 10:00: exit 1`. Where that line is empty or ends with ":", the next one
    that says something belongs to it ("Command failed: disk full"). Another error is a row of its own, also when only the
    folder of a path is another, which the row doesn't show. Runs that ended another way between the
    first and the last of them keep their own row, and are counted here: `failed 41 of 120 times`. Without "of" nothing else
    happened to the job in that time. `href` is the job; one run alone keeps its own.
  - Starts of sessions without a title: `12 sessions started in owner/repo`, with the repository, `whoLabel` and `project`
    only where all have the same. `ref` and `href` are `null`. Not with `?q=` or `?type=session`.

  The log is read a month at a time, and a month again only after its file changed.
