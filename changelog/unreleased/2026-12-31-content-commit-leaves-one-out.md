---
type: Fixed
summary: "One file with a key no longer stops the saving of all your other content — The content-commit job (commit-content.mjs --machine) leaves out only the file with what looks like a key, or a link to another place, commits the rest, and still ends with an error that names what it left out. Nothing is pushed until that is repaired."
---

## What changed

- `commit-content.mjs --machine` commits all files without a finding. Before, one finding or one link stopped the whole run, so nothing in the workspace was committed until somebody repaired that file.
- The run still ends with an error (1 for a key, 2 for a link) and names the file with its rule, or the link. Before, the message about a link didn't say which one. Hundreds of links at once, as in a `node_modules` that pnpm made, still stop the whole run.
- With `--push` such a run commits but pushes nothing, and Overview says why, as before.
- `--paths` is unchanged: it commits all it was given, or nothing.

## Upgrade steps

None.
