---
type: Added
summary: "New shared UI package for the dashboard redesign — packages/ui holds the design tokens (Dodd Carbon v2, dark only), a vendored subset of Tabler icons and Dodd's eight status glyphs with a Status component, for the dashboard and the View Kit to share. Nothing in an install changes until the dashboard adopts it."
---

## What changed
- New workspace package `@dodd/ui` (`packages/ui`, private, TypeScript source, no bundle step).
- Tokens: `src/tokens/tokens.json` generates `tokens.css` and `tokens.ts` (`pnpm --filter @dodd/ui build`).
- Icons: `scripts/vendor-icons.mjs` copies the approved subset from the pinned `@tabler/icons` 3.60.0 (a devDependency only) into committed data, with Tabler's MIT licence in `vendor/tabler/LICENSE`. `Icon` (React) and `iconSvg` (plain string) draw it.
- Status: the eight glyphs, a `Status` component and `statusHtml`, with `status.css`.
- CI runs `pnpm --filter @dodd/ui selftest`; `docs/maintenance.md` and `docs/architecture.md` list the package.

## Upgrade steps
None.
