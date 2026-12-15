# Two-module fixture pack

A contract pack (`dodd.pack.yaml`, `schema: dodd.pack/1`) with two modules, used by the pack lock
tests (`ops/scripts/packs.selftest.mjs`) and by the pack author guide in `docs/modules-and-packs.md`:

- `fx-alpha`: one job, `alpha-digest`, that succeeds.
- `fx-beta`: one page, `beta`, and one job, `beta-worker`, that always fails (a failing worker must not
  change what the gate loads or what the lock pins).
