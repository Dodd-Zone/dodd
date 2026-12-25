---
type: Fixed
summary: "A pack that brings everything it needs, such as GitHub, installs and updates without pnpm"
---

## What changed

- `dodd packs install github` no longer stops with `could not run pnpm` on a computer that has only Node and Git. A pack is installed with pnpm only when its `package.json` names packages it runs with; tools for its author no longer count.
- The same holds for `dodd update` in an installed release.
