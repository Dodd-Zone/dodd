---
type: Changed
summary: "A new component in `@dodd/ui` needs no line in its `package.json` — its folder's `index.ts`, `<name>.css` and `html.ts` are its entries."
---

## What changed
`packages/ui/package.json` has three patterns for new components. The entries that exist keep their files. Internal files
stay unreachable, and the self-test checks it.
