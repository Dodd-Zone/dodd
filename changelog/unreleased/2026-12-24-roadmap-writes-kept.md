---
type: Fixed
summary: "Roadmaps: two programs that change one at the same moment both keep their change, and your comments in its files stay."
---

## What changed
- A step update or a sync takes a lock in `.dodd/run/roadmap-writes.sqlite`. A second writer waits up to 5 seconds,
  then fails and writes nothing. A process that ends releases the lock.
- A write to a YAML file changes the lines of the change and leaves the rest: comments, order, quotes and unknown
  fields. A change that can't be written that way (an anchor or alias that another line repeats, comments inside a
  value that goes) is refused, and the file is left to edit by hand. JSON files are written as before.
- A sync names the streams it could not read (`skipped`).
- An owner action of a roadmap written in one file counts once, not twice.
- A `closed:` date in the future does not close a roadmap yet. While `roadmap.yaml` can't be parsed, the closing lines
  of the README don't close it either.
- Health says when two projects share the name a roadmap gives, and the reason for an unreadable stream no longer
  repeats words of its file.
