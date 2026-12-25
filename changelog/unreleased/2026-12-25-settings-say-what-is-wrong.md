---
type: Fixed
summary: "Settings that can't be used say so: `dodd packs status` names the reason, and a mistake in `project-context.yaml` comes with its place."
---

## What changed

- `dodd packs status` also reads a `moduleRoots` in brackets (`[a, b]`), in brackets over several lines, and as a list
  right under its key. Before, it showed no packs for these and didn't say why. It now names a folder that isn't there,
  an entry without a path, and a form that it can't read.
- An update stops for more settings that it can't use, and names the file, instead of going on without the packs: a
  file saved as UTF-16, or one with only a word or a list in it. `dodd doctor` names the reason too.
- One mistake in `project-context.yaml` keeps the knowledge of all projects closed. The message now names the place, and
  the key or the project when its name is a plain word.
