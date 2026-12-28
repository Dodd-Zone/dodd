---
type: Security
summary: "Dodd checks the program file of its database (SQLite) before it uses it: only the exact file that this version was tested with, on Node 24 to 26."
---

## What changed

- The file comes from the maker's release on GitHub, which can be changed at any time. Its SHA-256 for each system is now in the core, and `ensure-native.mjs` compares it before anything loads the file. Another file is refused and thrown away.
- A Node.js without such a file (today everything but 24, 25 and 26) is told so. Before, Dodd took what the maker had for it.
- If you develop on the core: `pnpm install` no longer fetches this file, `node ops/scripts/ensure-native.mjs` does. `dodd start` runs it, as before.
