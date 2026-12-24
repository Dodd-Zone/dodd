# Feedback `/system?tab=feedback`

**Feedback reports** (`/api/feedback`; the dialog is below, the list comes with the redesign): what the
user or an agent writes down as wrong or missing in Dodd. Each report is one folder,
`.dodd/feedback/<id>/`, with `report.json` and, if the user added one, the picture. **Nothing is
sent anywhere.** A backup that includes `.dodd` includes them; an older Dodd ignores the folder.
- A report has a kind (`looks-wrong`, `doesnt-work`, `confusing`, `missing`, `idea`), what happened and
  what was expected (5000 characters each), the page's name, a dashboard address of the record, and the
  technical details, kept character for character in that one file and in no log. The title is the first
  line with something to see; it and the page's name carry no hidden characters. The address is kept as a
  browser resolves it and never leads to another site or to `/api`.
- A picture is PNG, JPEG or WebP by its first bytes and at most 5 MB, else nothing is stored.
  `GET /api/feedback/<id>/image` serves it with the response rules of a project's logo.
- `GET /api/feedback?kind=&who=me|agent&status=waiting|kept&q=` gives `{ reports, total, all, unread }`,
  newest first; `GET /api/feedback/<id>` one report. Each has a `title` and a `digest`. A report that is
  damaged or made by a newer Dodd is in `unread` with its `id` and a `digest`, and can only be rejected.
- Writing is accepted from the dashboard's own page only. The user's report is kept at once. An agent's
  (the MCP tool `feedback_report`) waits until `POST /api/feedback/<id> { action: "keep" | "reject",
  expected: <digest> }`; reject deletes it for good. At most 20 wait at a time. The one that waits is an item of
  [Review](../dashboard.md#review-review), where it is read and kept or rejected.

**The Feedback dialog** opens from the menu's footer, from More on a phone and from the palette.
It asks for the kind, what happened and what was expected, shows the page and record it was opened from
as a row that can be taken off, takes one picture that the user chooses or pastes (Dodd never takes one) and shows
the technical details as text that can be changed or emptied. "Keep in workspace" (or Ctrl+Enter) saves
the report; nothing is sent.
- What was typed stays when the dialog is closed (Escape, Back, the cross, a press beside it) and the
  texts also survive a reload and are the same in another tab (the browser's `localStorage`), until the
  report is kept or "Cancel" gives them up; "Cancel" asks first. The picture stays until the page is
  reloaded. A save that fails says why and keeps everything.
- The technical details start as Dodd's version, the system (`Windows 11, Node 26`), the page's name,
  the packs and the page's last errors. They never hold a token, a folder, a person's name or the name of
  a task or project: `GET /api/feedback/context` names a pack only when it is in the public catalog and
  counts the others, and an error is one line made of known words: the time, then either a method, the
  route of the API with `:id` for every part a caller names, and the status (500 and more, or "no
  answer"), or the kind of an error. No message and no query. The last 10 are held in memory until a reload.
- The record is the address without a typed search (`?q=`). It is a field of its own, not a part of the
  technical details.

<!-- WAVE: to be merged into the text above -->

# System > Feedback

`/system?tab=feedback` lists the feedback reports kept in the workspace, newest first, with a search and
the filters Kind, Who and Status (`?q=&kind=&who=&status=`). What a report is, and the dialog that writes
one, stand under "Feedback reports" in [dashboard.md](../dashboard.md).

- A row opens the report beside the list (`?report=<id>`): the texts, the page and record, the technical
  details as they were kept and the picture. Nothing is sent.
- A waiting report of an agent has the way to Review, where it is kept or rejected.
- A report that can't be read has its row at the top and is rejected there, which deletes its folder for
  good.
- The message "Feedback kept" of the dialog has "Open", which shows the new report here.
