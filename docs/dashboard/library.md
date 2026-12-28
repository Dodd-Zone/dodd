# Library `/library`

Every document of the workspace, last changed first.

- **Search** finds words in title, path, type, project, tags and text. It knows `kind:`, `status:`, `tag:` and `job:`.
- **Filters:** Type, Project, Updated; ready-made ones for unread reports, active missions and the last 7 days. **Mark all read** asks first.
- **A document** opens beside the list, and alone at `/library/item/<id>`; any file in `content/` can be opened there. Opening writes nothing. Under the text stand its mission, project, sources and what cites it.
- **`[[name]]`** finds a document by path, slug, file name, title, folder or one of its `aliases:`. If several fit, the one whose own slug, file name or title it is wins.
- **Sources** (`sources:` in the header) that are gone or changed since they were cited are marked ([lessons.md](../lessons.md), "Source citations").
- **A link that leads nowhere** is plain text and says so. A picture from another website waits for a press.
- **What can't be read** is named above the list; a document with a damaged header still shows, by its name.

**Speed:** headers and first lines are kept in `.dodd/cache/kept/documents-<port>.json`, so a start reads only what changed. A file system without change dates (FAT, exFAT, some network mounts) can hide a replaced file of the same size and date; **Retry** or a restart reads it.
You can delete the file.

Routes: `GET /api/library/record?id=`, and `GET /api/library/picture?id=` (up to 10 MB, inside the folders that the Library reads).
