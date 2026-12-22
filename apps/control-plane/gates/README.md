# Dashboard lint gates

New dashboard code cannot add raw colours, raw controls or legacy classes. Today's violations are counted
in two suppression files, and those counts may only go down. `scripts/gates.selftest.mjs`, part of
`pnpm --filter @dodd/control-plane selftest`, runs the gates on the real tree and on the fixtures.

| Gate | Covers | Bans |
|------|--------|------|
| Stylelint (`stylelint.gates.mjs`) | every `.css` in `apps/control-plane` and `packages/ui` | hex, named and functional colours outside the two `tokens.css`; unknown custom properties; legacy class families |
| ESLint (`eslint.gates.mjs`) | the dashboard's JS and TS, without tests and scripts | raw `button`, `input`, `select`, `textarea` outside `components/ui`; the old `ui/Inspector`; legacy classes in `className`; colour literals in `style`, `fill`, `stroke`, `color` |

A third gate, `edges.mjs`, counts coloured left edges (P1): a left border or left inset shadow in any
colour but the separator ones. One case is allowed: the 2px accent bar on the selected row.

No recommended rule set is on. `policy.json` holds what is covered, exempt and banned. A disable comment
cannot switch a gate off, and one that names a gate rule (or no rule) fails. A custom property is known when
its own file, a `tokens.css` or a `css.referenceFiles` sheet defines it.

## Ratchet

`ratchet.mjs` compares the checkout with its merge base and fails when a suppression count grows, a
`known-bugs.json` entry is added, `policy.json` covers less or exempts more, or the base's bad fixtures no
longer fail as often. It lists changed gate files for review. In GitHub Actions it takes the base from the
event and fetches it into the shallow checkout; elsewhere it uses `git merge-base HEAD origin/stage`, or
`DODD_GATES_BASE=<sha>`. Without a base it fails. It cannot stop an edit to its own code: review does.

## Commands

```sh
pnpm --filter @dodd/control-plane gates         # check
pnpm --filter @dodd/control-plane gates:prune   # after fixing violations: lower the counts
```

A new violation fails and lists its lines. Fix the code; do not raise a count. A fixed violation also
fails until you prune, so a count never leaves room for the next one. A count is per file and rule, so
swapping one violation for another in the same file still passes; moving old code into a new file does not.

The suppression files were written by the linters themselves, and the edge counter writes its own
(only needed when a new rule is added):

```sh
node apps/control-plane/node_modules/stylelint/bin/stylelint.mjs --config apps/control-plane/gates/stylelint.gates.mjs --ignore-disables \
  --suppress --suppress-location apps/control-plane/gates/stylelint-suppressions.json \
  "apps/control-plane/**/*.css" "packages/ui/**/*.css" "!**/node_modules/**" "!**/.*/**" "!apps/control-plane/gates/**"
node apps/control-plane/node_modules/eslint/bin/eslint.js -c apps/control-plane/gates/eslint.gates.mjs \
  --suppress-all --suppressions-location apps/control-plane/gates/eslint-suppressions.json apps/control-plane
node apps/control-plane/gates/gates.mjs edges-baseline
```
