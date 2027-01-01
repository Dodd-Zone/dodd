---
type: Fixed
summary: "The guard no longer stops `find … | xargs rm --help` and `mv --version`, which only show a text"
---

## What changed

- Behind a `find`, `xargs rm` and `xargs mv` with only `--help` or `--version` pass, also with `xargs -0`. They were stopped as if they deleted or moved what the `find` lists.
- Only this form passes, alone in its call and with simple tests in the `find`. With anything more in the command it is judged as before.
- The dodd plugin is 0.18.2.
