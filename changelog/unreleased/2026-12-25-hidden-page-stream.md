---
type: Fixed
summary: "Many open tabs no longer block the dashboard — a page that isn't seen gives its connection back, and is read again when you return to it."
---

## What changed
Most pages follow changes on disk through a connection that stays open. A browser opens at most six connections to one address for all its
tabs together, so with six such pages open the next page, or a save, waited until a tab was closed. Now only a page that is seen holds one.
A page you return to is read once, so it shows what changed in the meantime. What you typed, the focus and the place on the page stay.
