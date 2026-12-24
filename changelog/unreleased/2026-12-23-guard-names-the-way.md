---
type: Changed
summary: "The approval guard blocks an agent's call and names the right way instead of asking you; it asks only about a few exact commands."
---

## What changed

Until now the guard asked you each time an agent's call named something that only you approve: lesson, skill and app approvals, knowledge updates, pack rights, the pack lock. Most of those questions were about a text or a search. Now it blocks such a call, tells the agent what to do instead (a link for you, a preview, Write or Read instead of a shell command) and quotes the words that stopped it.

You are asked only about these commands, each alone in its call and written exactly as its preview prints it:

- `dodd packs lock --write`, `dodd packs trust <owner>/<repo> --write` and `dodd pack-grant ... --yes`, each with its plan ID.
- `state-backup.mjs restore`.
- While a release is being prepared: a merge into `main`, and the release session's own merge into `stage`.

The question shows the whole command and a short code, so an answer that is remembered for a session does not fit another command. In Codex, which can't ask, these commands are blocked and you run them in a terminal.

- The guard also protects the pack trust record, `dodd.packs.trust.json`. The preview, reading the file and `dodd packs untrust` go through.
- It stops fewer commands that only read files or only name something in a text.
- A block or a question names every reason that applies. When not every reason fits or could be looked for, a sentence at the end says so.
- The guard answers in time on long commands.
- A message to another T3 thread may name these things, and an agent may commit the pack lock as it is with `commit-content.mjs`.
- While a release is being prepared, a merge into another branch than `main` and `stage` goes through, and other sessions' merges into `stage` are blocked instead of asked about.
- Text for a public repository with a local path or a private name in it is blocked instead of asked about.
- The lines at the start of a session name the Review page.

A lesson of yours with `guard: ask` asks as before.

## Upgrade steps
- **After:** start a new Claude Code, Codex or Antigravity session, so that it uses the updated guard.
- **After:** if you use Codex or Antigravity, run `dodd sync codex` or `dodd sync antigravity` once. Until then `doctor` warns that `AGENTS.md` or the Antigravity plugin files are out of date.
