---
type: Fixed
summary: "A slow or broken network no longer stops the download of the database's program file (SQLite) at the first failure, and setup and update say what happens."
---

## What changed

- `ensure-native.mjs` gives a connection 15 seconds (before: 5). A broken download, a server error or a network error is tried again, twice.
- "Not found" (404) is asked for once more: the maker's release can answer so for a moment. A file that is not the known one (SHA-256) is refused at once, as before.
- It always ends: after about 2 minutes at the latest, also with a proxy that never answers, where before it waited without end. The message names the limit and what to do next.
- `dodd setup` shows the download's lines while it waits. They begin with "Fetching the SQLite file for this Node version", no longer with "better-sqlite3 cannot load". When the file can't be had, it says so and ends, and does not start the dashboard only to wait for the same file again.
- A restart or an update waits for a start that is still downloading the file. Before, it gave up after 90 seconds, and up to three starts went on beside each other.
- When the download fails, a restart and the update of a release say why.
