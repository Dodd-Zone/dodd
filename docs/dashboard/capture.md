# Capture

One box for a note that goes to the Inbox. It opens from "Capture" in the top bar, the phone's Capture tab, the `n` key and the command
palette; in the middle of a wide window, and as a sheet on a phone.

- Ctrl+Enter (Cmd+Enter on a Mac) or "Save" sends it; Enter alone is a new line. A message "Saved to Inbox" follows, and "Open" leads to the
  note.
- Closing keeps the text, also over a reload, until it is saved or cleared.
- When saving fails, the text stays and the dialog says why. When the answer is lost, or doesn't come within 30 seconds, the dialog looks in the Inbox whether the note arrived;
  while the Inbox can't be read it says that this isn't known, and it looks again before it sends anything. If the
  earlier note turns out to be saved and the box holds more, it says that these words are not saved yet and waits for another "Save". An earlier note that is
  found when the dialog opens leaves it open for the next one.
- When another window sends a note at the same time, nothing is sent from here until "Save" is pressed again.
- A project is chosen, and another kind of item is made, when the note is processed in the [Inbox](inbox.md).

It writes `content/inbox/<date>-<slug>.md` (`POST /api/inbox`). Text up to the first `:` becomes the name, else the first words.
