# Capture

One box for a note that goes to the [Inbox](inbox.md): **Capture** in the top bar, the phone's Capture tab, the `n` key or the palette. Ctrl+Enter saves; Enter is a new line.

- Text before a first colon and space becomes the name ("test file: call Ann", at most 80 characters), else the first words. It writes `content/inbox/<date>-<slug>.md` (`POST /api/inbox`).
- What you typed stays until it is saved or cleared, also when saving fails.
- **When no answer comes within 30 seconds,** the box looks in the Inbox whether the note arrived before it sends anything again.
