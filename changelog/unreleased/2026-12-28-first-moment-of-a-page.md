---
type: Fixed
summary: "A page no longer misses a change that comes while it opens — what an agent or an editor saved between the reading of a page and its first moment on the screen stayed unseen until the next change or a reload. The page now notices and reads itself again."
---

## What changed

- An event stream (`/api/*/events`) begins with the time of the last change in its folders. A page that was read before that time is read again, once. Other pages are not.
- Streams of the same folder share one watcher, which stays for as long as the dashboard runs. Before, each open page had its own.
