---
type: Changed
summary: "For people who work on Dodd: the type check runs TypeScript 7, and `pnpm -r typecheck` is several times faster."
---

## What changed

Every `typecheck` script runs TypeScript 7.1.2, added as the dev dependency
`typescript-7`. `typescript` stays version 5: `next typegen`, `next build` and
`scripts/typecheck.mjs` use it as before. No `tsconfig.json` changed. The
dashboard has one declaration, `app/globals.css.d.ts`, for its style import.
