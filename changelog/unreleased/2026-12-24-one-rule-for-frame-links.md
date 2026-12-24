---
type: Changed
summary: "Links in a project's reports and app and in a pack's pages follow one rule."
---

## What changed
- The dashboard opens a link in a report or an app, not the frame. The middle button does nothing there. A press with Ctrl, Shift, Alt or Cmd opens a page of Dodd in the same tab, and does nothing else: it ticks no box.
- A document embedded in a report, an app or a pack's page with `<iframe srcdoc>` is shown like a picture: it can't be pressed or scrolled. If it is longer than its frame, give the frame its full height.
- Links that the documentation describes work as before.
