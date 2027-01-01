# Workspace migrations

A core change that an existing workspace needs (a new config key, a `content.yaml`
kind, a renamed file) ships here as `NNNN-<slug>.mjs`, so every install catches up
the same way. A new workspace from `templates/workspace/` already has the change and
needs none.

0.60.0 is the first public release: a fresh 0.60.0 workspace needed no migration.
`0021-core-rules-copy` is needed again whenever `CLAUDE.core.md` changed: it keeps the
workspace's copy of Dodd's rules up to date. The next one is **`0022-<slug>.mjs`**. Numbers 0001 to 0020 were
used before 0.60.0 and are never reused, so an install upgraded from an earlier core
cannot confuse a new migration with one it already recorded in
`<state>/migrations.json`.

How to write one, the runner (`ops/scripts/migrate.mjs`) and its journaled runs:
[docs/shipping.md](../docs/shipping.md), "Workspace migrations". Test it in
`ops/scripts/migrations.selftest.mjs`; synthetic examples of each kind are in
`ops/scripts/fixtures/migrations/`.
