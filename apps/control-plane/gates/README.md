# Dashboard lint gates

New dashboard code cannot add raw colours, raw controls or legacy classes. Today's violations are counted
in suppression files, and no rule's total may go up. `scripts/gates.selftest.mjs`, part of
`pnpm --filter @dodd/control-plane selftest`, runs the gates on the real tree and on the fixtures.

| Gate | Covers | Bans |
|------|--------|------|
| Stylelint (`stylelint.gates.mjs`) | every `.css` in `apps/control-plane` and `packages/ui` | hex, named and functional colours outside the two `tokens.css`; unknown custom properties; legacy class families |
| ESLint (`eslint.gates.mjs`) | the dashboard's JS and TS, without tests and scripts | raw `button`, `input`, `select`, `textarea` outside `components/ui`; the old `ui/Inspector`; legacy classes in `className`; colour literals in `style`, `fill`, `stroke`, `color`, and common colour names in `style`, `fill`, `stroke` |

A third gate, `edges.mjs`, counts coloured left edges (P1): a left border, a left inset shadow, or a narrow
bar down the left edge drawn with `::before` or `::after`, in any colour but the separator ones. None is
allowed, also not on the selected row (D66). It reads every stylesheet Stylelint reads, whatever its class
names. The one exception is `app/styles/review.css` in `edges-suppressions.json`, until the old Review pages
go; the self-test refuses another file there.

No recommended rule set is on. `policy.json` holds what is covered, exempt and banned. A disable comment
cannot switch a gate off, and one that names a gate rule (or no rule) fails. A custom property is known when
its own file, a `tokens.css` or a `css.referenceFiles` sheet defines it.

## Ratchet

`ratchet.mjs` compares the checkout with its merge base. It fails when a rule's suppressed total over all
files grows, a `known-bugs.json` entry is added, `policy.json` covers less or exempts more, or the base's
bad fixtures no longer fail as often. One file's count may grow when others fell by as much, so splitting
or renaming a file passes; the run prints what moved, for review, and lists changed gate files. In GitHub
Actions it takes the base from the event and fetches it into the shallow checkout; elsewhere it uses
`git merge-base HEAD origin/stage`. To choose another base, run `gates` with `DODD_GATES_BASE=<sha>`; the
self-test does not pass it on. Without a base it fails. It cannot stop an edit to its own code: review does.

Growth that is right (a revert, a new ban) gets an entry in `gates/allowed-growth.json`:

```json
[{ "rule": "dodd/raw-button", "count": 6, "reason": "revert of the Tasks rebuild" }]
```

Only entries the base does not have yet count, so one works for its own PR and again for the release PR.
Keep the old entries. The run prints the new ones.

## Commands

```sh
pnpm --filter @dodd/control-plane gates         # check
pnpm --filter @dodd/control-plane gates:prune   # after fixing violations: lower the counts
```

A new violation fails and says how far over the count is, what to use instead, and at most ten places,
the ones you changed first. Fix the code; do not raise a count. A fixed violation also fails until you
merge the latest `stage` and prune, so a count never leaves room for the next one. A count is per file and
rule, so swapping one violation for another in the same file still passes. When you rename or split a file,
stage it (`git add`) and run `gates:prune`: it moves the counts, as long as no rule's total grows.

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

## Known limits

- A class held in a variable is read only from the variable's own first value in the same file. Props,
  imports, later assignments and object keys without quotes are not followed.
- Only common colour names count, and not in a `color` prop, which components use for their own variants.
- `createElement` with a tag held in a variable, and a re-export of the old Inspector, are not seen.
- A second legacy class inside one selector (`.tk-a .tk-b`) does not add to the count.
- Coloured edges: a `border-left-width` takes its colour from the same rule only, and in a shadow a `var()`
  that ends the layer is read as the colour.
