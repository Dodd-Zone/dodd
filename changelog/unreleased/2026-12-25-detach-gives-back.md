---
type: Fixed
summary: "Detaching Claude Code or Codex puts your own settings back instead of deleting them."
---

## What changed

- `dodd sync claude-code --attach` and `dodd sync codex --only attach` set some environment values, plugins and
  marketplaces of the workspace in your home. Where you had a value of your own under the same name, `--detach` deleted
  it. Now attach writes down what was there, and `--detach` puts it back.
- A home attached before this release has no such note. Attach can't know there what you had.
