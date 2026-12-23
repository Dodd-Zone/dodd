---
type: Added
summary: "A search index over what was said in your sessions — the groundwork for the new Sessions page; nothing uses it yet."
---

## What changed
- `scripts/sessions-index.cjs` builds an index of the words you and the agents wrote in Claude Code and Codex sessions, without tool calls, results, thinking or the text a harness adds. It is a file in `.dodd/cache/sessions-index/`, never in a backup, and can be deleted at any time. Secrets such as tokens and passwords are masked before a text is stored, so the search doesn't find them.
- The index is built by one child process with lower priority, only when a page asks and a session changed. After the first build it reads only the new end of a file.
- The text of a session whose file is gone is removed from the index files, not only hidden, also when a run was stopped in between. A staging copy of the workspace no longer takes `.dodd/cache/` along.
