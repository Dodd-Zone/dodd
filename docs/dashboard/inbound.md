# Inbound `/inbound`

One tab per source declared by modules (`contributes.inbound` with
`page: inbound`). The core has four:

| Tab | Grouping | Notes |
| --- | --- | --- |
| GitHub | by repository | Searches with `gh`. "Awaiting my review" is only reviews requested from you personally (`user-review-requested:@me`); one asked of a team you belong to is not listed or counted. "My PRs" is your open pull requests. Every pull request row shows its CI (passing, failing, running or no checks), draft and review decision, open review threads and comment count (one GraphQL search per list; threads count the first 100 on a PR). Filters: awaiting my review, my PRs, needs work (failing CI, open threads or changes requested), issues. |
| Jira | by project | Read from `.dodd/cache/inbound/`. |
| Slack | by day | Read from `.dodd/cache/inbound/`. |
| Calendar | by day | Shows your RSVP. |

The page uses the shared page frame: the heading with one line of counts (active
records and owner decisions across every source), the sources as tabs with their
counts, then a toolbar and the register. The sources are one joined control (a tab per source with its count), with how fresh the open
source is at its right ("Fetched 4m ago"; amber when it is old or its job is off). A source that failed
or is partial, and a source that did not load, is named in one line under the control; the open source's own
failure replaces its register with an error block. The toolbar has a search box (it filters the
open source's titles and keys), the source's own filters (one joined control with counts) and an **Archived** switch.
Each row has **Details**, which opens the record in the inspector beside the register
(a sheet at 1240px and under, a full page with Back on a phone), and **Archive in Dodd** (labelled on a
phone too). On a phone each row is a card with its title in full.

Archiving a row means it is done in Dodd; it changes nothing at the source. A notice above the
register confirms "Archived in Dodd · source unchanged" and offers **Undo**, which writes back
the archive entry the row had before (a row that had returned is marked Returned again). It returns if the item gets new activity, and for
three days after that the row is marked **Returned** (a banner above the register counts them and **Show them** lists only those).
The archive lives in `.dodd/inbound/archive.json`. Where the row asked for a decision, its
entry also records what it asked (`decision`: the label, the title and the source's name),
read from the source when the row is archived; the Review history uses it. A routine row is
recorded as `null`, one the source couldn't send as `"unknown"`. An entry keeps the one it
replaced (up to three back), so Undo brings it back as it was. A file that can't be read is
never written over: archiving is refused until it is repaired or moved away. A row whose
source marked it as an owner decision shows **Owner decision**; it is the same record as the item in Review.
Its inspector links to Review and warns that archiving it here removes it from Inbound and Review
until it is restored or shows new activity, without resolving the decision; the archive notice
says so again, and Undo puts it back in both.
Opening a record never writes anything. There is no read or unread state and no
content digest: Inbound shows what the source reports now.

**Promote to task** (a call only: the page has no button for it yet) makes one task
from one item of those `GET /api/inbound` lists (a source of Pulse or of a pack's own page answers 404):
`POST /api/inbound/promote`. Each row of the read then names it in `task`
(`{id, key, title, status, href}`, else `null`). The task's `source` (`inbound:<source>:<key>`, or
`inbound:<source>#<sha256 of the key's UTF-16 bytes>` when the key doesn't fit) is the only record, so a
task moved to another project or finished stays the item's, and one in the trash doesn't count. The title
is the item's in one line, at most 200 characters; the notes quote the item's text as text of others, at
most 2000 characters; characters nobody can see are taken out of both. Its address goes into `links` when
it is http or https without a sign-in; a longer one than a link holds goes into the notes, and one over
2000 characters is left out, which the notes say. Nothing is sent to, or changed at, the source. When the
tasks or a task file can't be read, the read says so in `tasksUnread` (a `null` may then be wrong), and
nothing is made until the file is repaired if it may be this item's task. Nothing is made either when the
item's project isn't found while a project file can't be read.

Each tab shows how fresh its data is, or why it is missing; a failed or missing
source uses the state kit's error and partial blocks.

<!-- WAVE: to be merged into the text above -->

# Inbound

This takes the place of "Inbound `/inbound`" in [dashboard.md](../dashboard.md) until the parts of that file are put together.

`/inbound` lists what the installed sources report (frames `0045`, `0047`), a list page of the page kit
(`components/inbound/InboundList.tsx`, `lib/pages/inbound.ts`). The core ships no source: a module adds one
([modules-and-packs.md](../modules-and-packs.md), "Inbound identity and actions"), and a source that a pack page lists is on that
page, not here. With no source at all the page says "No sources are connected yet"; a module connects one by declaring it under
`contributes.inbound` in its `dodd.module.yaml`.

- **Groups:** one for each source, with how it was read ("read 4 min ago", "read in part", "could not read", "out of date"). A source
  that failed, was read only in part or was never read is named above the list with its reason and Retry, whatever rows are drawn;
  it never reads as a source with no records, and the count is then "at least". One whose rows were all read but are old (its job is
  switched off, say) says why in its group's header. A source's own table note stands at the top of its group.
- **A row:** the source (for a record of a repository, a key like `owner/repo#12`, the repository's name, with its
  owner where two have the same name), the title, a project
  where the source gives one, the time of its last activity, and its state: **Open**, what the source asks the owner to decide in
  the words its item has in Review (**Decision requested** where it gives none), **Returned** (it was archived and shows new
  activity, for three days) or **Archived**.
- **Filters:** search (title, key, source and project), Source, Status (**Active** by default, Returned, Archived) and, where a
  source declares filters of its own, **Show**. The address holds them: `?q=`, `?source=`, `?status=`, `?filter=`. An old `?tab=`
  address is answered as `?source=`.
- **The record** (`?record=<source>:<key>`, `components/inbound/InboundRecordPanel.tsx`) stands beside the list, on a phone in its
  place: what the source says about it (its line under the title, then its facts, texts and commands), **Open at** the source,
  **Open in Review** for a decision request, **Make a task** and **Archive in Dodd**. Opening it writes nothing. The facts are the
  source's table columns and its own facts; a record of a repository says Repository, Number and Kind first (**Your pull
  request** where the source says it is yours; a kind of the source's own stays as it wrote it). Left out: the column that repeats
  the title, a column the table hides because every row says the same, and `#` where the number stands already. A time reads as
  in the row. **Open in Review** opens that item (`/review?item=inbound:<source>/<key>`; for an archived record,
  in Review's history).
- **Make a task** copies the record into one task: its title, its text as a quote, a link back where it has a web address, and its project where Dodd knows it (else the default project of the task settings)
  (`POST /api/inbound/promote`, `lib/data/inbound-tasks.ts`). From then on the record shows the task and its status in place of the
  button, also when the task is done; a task in the trash doesn't count. Two presses or two tabs give one task. A refusal says why
  and makes nothing: the source no longer sends the record, the source or the tasks can't be read, or something else is writing
  tasks. While a task file can't be read, the record says that it may have a task already. Nothing changes at the source.
- **Archive in Dodd** hides the record here, and from Review, until the source shows newer activity. Nothing changes at the source.
  The message after it has **Undo**, and an archived record has **Restore**. Archiving what is archived already changes nothing, so
  two tabs or two presses leave one entry, and either Undo takes it back. The archive is `.dodd/inbound/archive.json`; while that
  file can't be read, archived records are listed as open, the page says so, and nothing is written over it.
- **Keys:** `j` and `k` step through the records, `e` archives or restores the open one (it stays open) and `o` opens it at its
  source. Enter on a row opens its record.
