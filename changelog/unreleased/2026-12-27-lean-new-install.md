---
type: Changed
summary: "A new install no longer shows what only the maintainers of Dodd need — the jobs council-queue-reporter and scratch-sweep are in no list until dodd.config.yaml has an entry for them, and the skills ship, branch-protection-audit and gha-quoting-audit moved to the plugin dodd-maintainer. A workspace that runs one of the jobs keeps running it."
---

## What changed

- The jobs `council-queue-reporter` and `scratch-sweep` have `audience: maintainer`. They are missing from System > Jobs, the search and `jobs list`
  unless `dodd.config.yaml` has an entry for them under `jobs`. With one, they run as before: same names, settings and history. If you ran `scratch-sweep` only by hand and have no entry,
  the job and its earlier runs are not shown until you add `jobs.scratch-sweep.enabled: false` to `dodd.config.yaml`; nothing is deleted.
- The settings `council*` are no longer in the list of the module `updates`; the job's own `config.yaml` describes them. Values you have set still count.
- The skills `dodd:ship`, `dodd:branch-protection-audit` and `dodd:gha-quoting-audit` are now `dodd-maintainer:ship` and so on, in a second plugin of
  the same marketplace. `dodd sync antigravity` copies them only when the workspace enables that plugin.
- The instructions for agents (`CLAUDE.core.md`, `dodd:admin`) say less about developing Dodd. The rules are in `docs/shipping.md`.
- The Dodd plugin is version 0.18.0.

## Upgrade steps

- **After:** only if you develop Dodd itself: run `claude plugin install dodd-maintainer@dodd --scope project` in the workspace to have the skills `ship`, `branch-protection-audit` and `gha-quoting-audit` back, then `dodd sync antigravity` if you use Antigravity.
- **Verify:** if you run `council-queue-reporter` or `scratch-sweep`, System > Jobs still shows the job as on, with its earlier runs.
