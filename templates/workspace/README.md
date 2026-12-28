# Dodd workspace template

`setup.mjs` makes a workspace for you (`<core>/docs/setup.md`). By hand, copy this
folder next to the core checkout, outside it, and edit what "By hand" in that page
lists. Leave the launchers (`start.*`, `open.*`) as they are: when the core is not the
`dodd-core` folder beside the workspace, set the `DODD_CORE` environment variable. An
edited launcher is refused.

Keep the workspace in its own private git repo if you want history for your
content. Ignore `.env` and `.dodd/`.

Full guide: `<core>/docs/setup.md`.
