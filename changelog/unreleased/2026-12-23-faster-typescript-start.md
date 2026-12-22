---
type: Changed
summary: "Dodd's own TypeScript programs and tests start faster, most of all on Windows: tsx 4.23.16 no longer looks for many files that don't exist."
---

## What changed
- `tsx`, which runs TypeScript files directly, goes from 4.22.4 to 4.23.16 in every package. For an import such as `./text.ts` the old version first tried `text.ts.ts` and four more names, and each wrong name started a long search.
- Measured on Windows with the self-test of `packages/ui`: 15.6 seconds before, 1.4 seconds after, with the same 35 tests.

## Upgrade steps
- **Automatic:** the update installs the new version.
