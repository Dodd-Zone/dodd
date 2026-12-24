---
type: Fixed
summary: "Review no longer says \"0 of 0+\", finds what only History has, and Inbound names a file it can't read without its full path."
---

## What changed

- When nothing waits and a kind of item can't be read, the count over the list says "–", as the menu does. Before, it said "0 of 0+".
- An address of something that only History has, such as the first approval of all lessons, opens that decision under Waiting. Before, it said "Not found".
- When a file of a module can't be read, Inbound and the Overview name the module's folder and file, not where they are on this computer.
- When marking an idea as done fails twice for different reasons, the details of the first failure no longer stand under the second.

## Removed

- `POST /api/fs` no longer answers `op: "reveal"`, which showed a file in the file manager. No page used it any more.
