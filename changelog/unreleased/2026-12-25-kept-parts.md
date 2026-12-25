---
type: Fixed
summary: "Texts in other scripts than Latin keep their facts and get ids of their own, and long lesson lists no longer push out the session's own lines."
---

## What changed

- A long compaction summary in Cyrillic, Chinese or another script pushed the files, tasks and pull requests out of the
  session's checkpoint.
- The second lesson with a title without Latin letters could not be accepted, because its id was taken.
- With many always-on lessons, a session's start left out its own id and the warnings. These lines now keep up to half of
  the room, the warning about missing instructions comes first, and the text says how many lessons did not fit.
