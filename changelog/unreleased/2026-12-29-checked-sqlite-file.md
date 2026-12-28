---
type: Security
summary: "When Dodd downloads the program file of its database (SQLite), it takes only the exact file that this version knows, for Node 24 to 26."
---

## What changed

- The file comes from the maker's release on GitHub, which can be changed at any time. Its SHA-256 for each system is now in the core, and `ensure-native.mjs` compares a downloaded file before anything loads it. Another file is refused and thrown away.
- A file that is already there and loads is not compared: one that you built yourself, or the old one in a clone that you update.
- A Node.js without such a file (today everything but 24, 25 and 26) is told so. Before, Dodd took what the maker had for it.
- If you develop on the core: `pnpm install` no longer fetches this file, `node ops/scripts/ensure-native.mjs` does. `dodd start` runs it, as before. It does not read a proxy or mirror from `.npmrc`: set `HTTPS_PROXY` or `npm_config_better_sqlite3_binary_host`.
