# Capture

| Action | Where | Writes |
| --- | --- | --- |
| Brain dump | Capture in the top bar, key `n`, the palette, the phone's Capture tab: the capture dialog. | It opens as the brain dump: one box (`POST /api/inbox`). Enter or Save saves; Shift Enter adds a line. It writes `content/inbox/<date>-<slug>.md`; text up to the first `:` becomes the name, else the first words. **More options** shows **Capture new item**: a new typed item (mission, roadmap, decision, learning, lesson) from the `content.yaml` capture spec; an inbox note from there is written by the brain-dump path too. A broken Library link opens the full form with its slug. |

Capture opens on Inbox when that kind is available. The slug is derived from the
title unless you enter a slug. In the Inbox, Process asks what to make
of the note: a task (the default; its title starts as the note's own and nothing is
written until Create) or a content item. The panel then says what was made, with a link to
it. Processing the same note again, from a stale list or a second tab, creates nothing: the
task it already became is shown.

<!-- WAVE: to be merged into the text above -->

# Capture

One box for a note that goes to the Inbox. It opens from "Capture" in the top bar, the phone's Capture tab, the `n` key and the command
palette; in the middle of a wide window, and as a sheet on a phone.

- Ctrl+Enter (Cmd+Enter on a Mac) or "Save" sends it; Enter alone is a new line. A message "Saved to Inbox" follows, and "Open" leads to the
  note.
- Closing keeps the text, also over a reload, until it is saved or cleared.
- When saving fails, the text stays and the dialog says why. When the answer is lost, the dialog looks in the Inbox whether the note arrived;
  while the Inbox can't be read it says that this isn't known, and it looks again before it sends anything. If the
  earlier note turns out to be saved and the box holds more, it says that these words are not saved yet and waits for another "Save".
- A project is chosen, and another kind of item is made, when the note is processed in the Inbox.
