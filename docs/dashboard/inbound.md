# Inbound `/inbound`

`/inbound` lists what the installed sources report (frames `0045`, `0047`), a list page of the page kit
(`components/inbound/InboundList.tsx`, `lib/pages/inbound.ts`). The core ships no source: a module adds one
([modules-and-packs.md](../modules-and-packs.md), "Inbound identity and actions"), and a source that a pack page lists is on that
page, not here. With no source at all the page says "No sources are connected yet" and that a pack adds one; a module connects one by declaring it under
`contributes.inbound` in its `dodd.module.yaml`.

- **What can't be read is not "no sources":** where `dodd.config.yaml` can't be used, or the folder or file of a pack or module isn't there or
  can't be read, the page names it above the list as "Inbound sources" and doesn't say that none is connected. A record whose source isn't known
  then can't be read, and "Make a task" is refused; neither says that the source no longer sends it. A pack that this computer never had is no fault.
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
  tasks. While a task file can't be read, the record says that it may have a task already, and Details names the file. Nothing changes at the source.
- **Archive in Dodd** hides the record here, and from Review, until the source shows newer activity. Nothing changes at the source.
  The message after it has **Undo**, and an archived record has **Restore**. Archiving what is archived already changes nothing, so
  two tabs or two presses leave one entry, and either Undo takes it back. The archive is `.dodd/inbound/archive.json`; while that
  file can't be read, archived records are listed as open, the page says so, and nothing is written over it.
- **A record that no source sends any more** while it is open says so. It can't be archived or made a task then; an archived one can still
  be restored. Where the last fetch failed, or the fetcher is off, the page says that it isn't known instead.
- **Keys:** `j` and `k` step through the records, `e` archives or restores the open one (it stays open) and `o` opens it at its
  source. Enter on a row opens its record.

**What a task keeps of its record** (`POST /api/inbound/promote`). Its `source` (`inbound:<source>:<key>`, or
`inbound:<source>#<sha256 of the key's UTF-16 bytes>` when the key doesn't fit) is the only mark, so a
task moved to another project or finished stays the record's. The title is the record's in one line, at most 200 characters; the
notes quote its text as text of others, at most 2000 characters; characters nobody can see are taken out of both. Its address goes
into `links` when it is http or https without a sign-in; a longer one than a link holds goes into the notes, and one over
2000 characters is left out, which the notes say. A source that is on no list of `GET /api/inbound` (one of a pack's own page) answers 404.
That read names the task of each row in `task` (`{id, key, title, status, href}`, else `null`), and says in `tasksUnread` when a
task file can't be read: a `null` may then be wrong.

**What the archive keeps.** Where the row asked for a decision, its entry in `.dodd/inbound/archive.json` also records what it asked
(`decision`: the label, the title and the source's name), read from the source when the row is archived; Review's history uses it. A
routine row is recorded as `null`, one the source couldn't send as `"unknown"`. An entry keeps the ones it replaced (up to three back), so
Undo brings it back as it was. While the file can't be read, archiving is refused until it is repaired or moved away.
