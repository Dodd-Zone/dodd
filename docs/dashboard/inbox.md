# Inbox `/inbox`

Work > Inbox lists the captured notes on the page kit, **newest captured first** (a note with no `captured` date counts
by its file time): one row per note with its first line, how long ago it was captured and its source. **Capture** is a
note from your own capture fields and the widget, **Agent** one from an agent that names itself or its session; a note
that names no source has no tag. `status` (Waiting first, then Processed and Archived), `q` (every word, in the title or
the text) and `note`, the open one, are in the address. The list reads again by itself when a note is captured,
processed, archived or deleted (`GET /api/inbox/events`), and no note opens by itself.

- **What is listed:** the notes in `content/inbox/`, and the ones in `inbox/triaged/`: *processed* became one or more
  tasks or an item of another kind, *archived* became nothing. A note that was filed as another kind before 0.66 has no
  file any more and is in no list.
- **A note that can't be read** (a hand-written title with an unquoted colon, say) is named above the rows with the
  reason; the others still show. An Inbox that can't be read at all is an error with **Retry**, never an empty list.
- **The open note** (`?note=<id>`) stands beside the list above 1240px, in a sheet below that, and on a full page with
  Back on a phone. Its address stays the same after it was processed or archived. A link to a note that has no file any
  more says so, one to a note in the trash offers **Restore from trash**, and one to a note
  that can't be read says why. Opening a note changes nothing.
- **What you type** about a note (its text, the title of the task, the reason) stays in this browser until it is sent or
  thrown away: also when another note is open, the list changes, the window gets another width, or the page is loaded
  again. A later note with the same name never gets it. When the note itself is gone, the text can still be copied.
- **Note** shows the text; **Edit** changes it, with one Save, and pressing the title changes that (`PATCH
  /api/inbox/note`). Where somebody else changed the same thing meanwhile, nothing is replaced unseen. While the text is
  not saved, Create and Archive wait.
- **Process** makes a task (**Title** and **Project**) or another kind of item (its domain and file name). **Preview**
  shows what would be made; nothing is written before **Create** (`POST /api/inbox/triage`, `POST /api/items/move-inbox`).
  The panel then says what was made, with a link to it. Pressing it in a second tab returns the task the note already
  became and creates nothing more. Another kind of item gets the title, the text and the properties of the note, and the
  note itself stays under *processed*. Where it can't be taken out of the Inbox, because another program holds the file,
  say, a message says so, and Create task can be pressed again without making a second one. **Open in Inbox** at a note in the
  Library leads here, too.
- **Archive** moves the note to `inbox/triaged/`, with a reason if you give one (`POST /api/inbox/archive`). **Undo** in the
  message takes it back, and so does **Move back to the Inbox** at the archived note, on any later day (`POST
  /api/inbox/restore`).
- **Delete** asks first, then moves a waiting or an archived note to the trash. **Undo** in the message takes it back; so
  does Tasks, Settings, Trash. A processed note is the record of what it became and can't be deleted here.

The number at the tab Inbox says how many notes wait.

`/library?view=inbox` redirects here, keeping `?item=` when it is an inbox note. The page is a Work tab (id `inbox` in
`display.pages`).
