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

**Rendered Markdown** reaches a page through `components/ui/RenderedMarkdown.tsx` (the old pages) or `RenderedDocument.tsx`
(`@dodd/ui`'s Document): both let a picture from another website wait for a press.

| Route | Does |
| --- | --- |
| `GET /library/record?id=` | One document as its panel and its page show it. |
| `GET /library/picture?id=` | A picture that lies beside a document: known by its first bytes, at most 10 MB, inside the folders that the Library reads only. |
