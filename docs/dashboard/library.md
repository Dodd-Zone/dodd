# Library `/library`

The Library lists every document of the workspace on the page kit, **what changed last first**: one row per document with
its type, title, project and how long ago its file changed. A session without a project of its own shows that of its
mission. A dot marks a report that was not read. Marking a report read does not count as a change, so the row stays
where it is. `q`, the filters, `sort` and `item`, the open document, are in the address. The list reads again by itself
when a document changes (`GET /api/library/events`), and no document opens by itself. The sections are the Knowledge
destination's tabs (Library, Lessons, Health); Dodd's own install is System > Versions and updates.

- **Search** matches every word, in the title, path, type, project and tags, and the whole search in the text of the
  documents, which the server looks up. It understands `kind:`, `status:`, `tag:` and `job:`. While it looks, the page
  says so, and not that nothing matches. When the texts can't be searched, an alert says so and the rest is still searched.
- **Filters:** Type, Project and Updated. The links above the rows are ready-made ones with their numbers: Unread
  reports, Active missions (as `missions-active` in `views.yaml` defines them) and Last 7 days. `status`, `job` and
  `tag` have no control: a link sets them, and a button takes them away. A value that no document has (`?project=GONE`)
  shows an empty list, never all of them. That holds for the choices from the data on every list page.
- **Mark all read** marks the unread reports among the rows that are drawn. It asks first, with that number, and says how
  many more are under Show more, also when all of them are.
- **What can't be read** is named above the rows, without a path of this PC, and the rest stays. A document with a
  damaged header is listed by its name and place. Retry looks at the files again (`POST /api/library/events`).
- **The open document** (`?item=<id>`) stands beside the list above 1240px, in a sheet below that, and on a full page
  with Back on a phone. Opening it writes nothing. It is read again in place when its file changes. A link to one that
  was moved or deleted says that it no longer exists; one in a folder that can't be read says that instead.
- **Old addresses:** `?view=` and `?kind=` become the filters that show the same. A view that no filter can say, such as
  Today or Stale watch, shows everything and says so. `?layout=feed` is the list itself.

**The document** has these tools: a status picker for missions (it edits the `status:` frontmatter in place); Copy path;
Mark read for reports (or `m`); Process, Edit and Delete for the notes that wait in the Inbox.

Its details fold holds properties, links out and linked from. Hovering a `[[wiki-link]]` shows a preview. A broken link
offers to create the missing item.
A `[[name]]` matches an item's path, slug, file name, title, session or mission
folder, or one of its frontmatter `aliases:`. When several items match, the one
whose own slug, file name or title it is wins, then one that lists it as an alias,
then the most recently changed.
- **Sources:** an item with `sources:` in its frontmatter shows them, each opening
  its item. One that is missing, out of range or changed since it was cited is
  marked ([lessons.md](../lessons.md), "Source citations").
- **Cited by:** the lessons and vault items whose `sources:` cite this item.

**Kept across starts.** What the lists need of each document (its header, first
heading and first paragraph) is kept in `.dodd/cache/kept/documents-<port>.json`, so
the first page after a start opens only the documents that changed. Every file's
dates, size and file number are still read at every start: an entry is used only
while they are those taken before the read that made it. A file changed less than
2 seconds before it was read, an unreadable file, a broken header and a file with
no change date are not kept. A header and heading are written out only up to set
limits, and so is the kept file.
The whole kept file is ignored when anything about it is in doubt: another core
version, build or schema number, another workspace, a cut-off or unreadable file,
(on macOS and Linux) another user's or one others may write, or one written after
the current time. It is written in one step, after the dashboard answers and at most
once a minute, and a start reads the documents ahead in small portions between
requests. What was deleted leaves it at the next change the dashboard sees, or within
an hour. Another port's file or temporary file with no write for 7 days is removed.
After three failed saves in a row the kept file is removed if it can be, and nothing
more is saved until the next start. `next dev` keeps nothing. Delete the file at any
time. Windows says when a file system has no change date (FAT, exFAT); macOS and
Linux give the modification date for it, and some network mounts (sshfs, for example)
have no real change date either, so there a file replaced by one of the same size and
date is not seen until it changes again. The number beside Review is not kept.

**The inbox editor** edits a brain-dump note: its file name, title, properties,
content and links.
- What you type is kept in this browser until you save or discard it: also when the list or the note changes, at another
  window width, on another page, after a reload, and when the note is gone. Opening another document, closing this one
  and Cancel ask before they discard it.
- What you type while a save is on its way stays in the form, marked as not saved yet, and a property that is filled in
  but not added is saved, too.
- When the note changed on the disk meanwhile, Save writes nothing and moves your text onto the newer version. Where both
  changed the same part it shows the newer one, and Save waits: only "Replace it with mine" puts your text in its place.
- Renaming the file rewrites every `[[link]]` to it in other documents.
- "Link from…" writes a link into another document, after you confirm.

`/library?view=inbox` redirects to [Inbox](inbox.md), keeping `?item=` when it is an inbox note.

The improvement ideas of sessions wait on [Review](../dashboard.md#review-review), and what was decided about them is in its
History ([dashboard/review.md](review.md)). Where they come from: [shipping.md](../shipping.md), "Ideas from
sessions".

<!-- WAVE: to be merged into the text above -->

# The open document of the Library

It takes the place of "The document", its details fold and "The inbox editor" in [dashboard.md](../dashboard.md), "Library
`/library`", until the two are put together. The list, its filters, `[[name]]`, sources and the file cache stand there as they are.

**The document** is the same beside the list and on its own page, `/library/item/<id>` (Open full page). Any file of the
workspace's content opens there, also one the list doesn't have, such as another file of a session. It is only read here,
except whether a report was read.

- **Its header** has the title, type, age and place, which a press copies. A report says whether it was read, with **Mark
  read** or **Mark unread** (or `m`); a failure says why. Everything else is changed where it is worked with, and the
  header leads there: Open mission, Open in Inbox, Open in Lessons, Open roadmap, Open the task.
- **Above the text** a line says what replaced it (`superseded_by:` there or `supersedes:` in the newer one). What else its
  header holds is in the fold Details.
- **Under the text:** a mission's sessions, the newest first; for a file of a session, the sessions before and after it and its
  other files; the mission, project, job and tags; and in folds the sources, what cites it, the links out, what links it and
  what it replaces.
- **Links** to other documents open in the same place, and Back returns. Hover or focus shows a preview. Links and pictures
  that count from the document's own folder work as well. One that leads nowhere is plain text that says so; it no longer
  offers to create the missing item.

**A captured note** is changed, processed, archived and deleted in the Inbox. The Library's editor of notes is gone, with
"Link from…" and its route `POST /api/items/link`.

**Rendered Markdown** reaches a page through `components/ui/RenderedDocument.tsx`
(`@dodd/ui`'s Document), which lets a picture from another website wait for a press.

| Route | Does |
| --- | --- |
| `GET /library/record?id=` | One document as its panel and its page show it. |
| `GET /library/picture?id=` | A picture that lies beside a document: known by its first bytes, at most 10 MB, inside the folders that the Library reads only. |
