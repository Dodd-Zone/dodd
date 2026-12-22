# Dashboard lint gates

New dashboard code cannot add raw colours, raw controls or legacy classes. Today's violations are counted
in two suppression files, and those counts may only go down. `scripts/gates.selftest.mjs`, part of
`pnpm --filter @dodd/control-plane selftest`, runs the gates on the real tree and on the fixtures.

| Gate | Covers | Bans |
|------|--------|------|
| Stylelint (`stylelint.gates.mjs`) | every `.css` in `apps/control-plane` and `packages/ui` | hex, named and functional colours outside the two `tokens.css`; unknown custom properties; legacy class families |
| ESLint (`eslint.gates.mjs`) | the dashboard's JS and TS, without tests and scripts | raw `button`, `input`, `select`, `textarea` outside `components/ui`; the old `ui/Inspector`; legacy classes in `className`; colour literals in `style`, `fill`, `stroke`, `color`, and common colour names in `style`, `fill`, `stroke` |

No recommended rule set is on. `policy.json` holds what is covered, exempt and banned. A disable comment
cannot switch a gate off, and one that names a gate rule (or no rule) fails. A custom property is known when
its own file, a `tokens.css` or a `css.referenceFiles` sheet defines it.

## Commands

```sh
pnpm --filter @dodd/control-plane gates         # check
pnpm --filter @dodd/control-plane gates:prune   # after fixing violations: lower the counts
```

A new violation fails and says how far over the count is, what to use instead, and at most ten places,
the ones you changed first. Fix the code; do not raise a count. A fixed violation also fails until you
merge the latest `stage` and prune, so a count never leaves room for the next one. A count is per file and
rule, so swapping one violation for another in the same file still passes; moving old code into a new file
does not. `gates:prune` moves a renamed file's counts to its new name (`git mv`, so git sees the rename).

## Known limits

- A class held in a variable is read only from the variable's own first value in the same file. Props,
  imports, later assignments and object keys without quotes are not followed.
- Only common colour names count, and not in a `color` prop, which components use for their own variants.
- `createElement` with a tag held in a variable, and a re-export of the old Inspector, are not seen.
- A second legacy class inside one selector (`.tk-a .tk-b`) does not add to the count.

The suppression files were written by the linters themselves (only needed when a new rule is added):

```sh
node apps/control-plane/node_modules/stylelint/bin/stylelint.mjs --config apps/control-plane/gates/stylelint.gates.mjs --ignore-disables \
  --suppress --suppress-location apps/control-plane/gates/stylelint-suppressions.json \
  "apps/control-plane/**/*.css" "packages/ui/**/*.css" "!**/node_modules/**" "!**/.*/**" "!apps/control-plane/gates/**"
node apps/control-plane/node_modules/eslint/bin/eslint.js -c apps/control-plane/gates/eslint.gates.mjs \
  --suppress-all --suppressions-location apps/control-plane/gates/eslint-suppressions.json apps/control-plane
```
