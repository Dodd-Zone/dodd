# @dodd/ui

The Dodd component library (D31, D32): one package that the dashboard (React) and the View Kit
(plain elements) both build from, so they share tokens, CSS and `data-part` names. This first
slice is the foundation only: design tokens, a vendored Tabler icon subset and the eight status
glyphs with a `Status` component. Components land here as they are approved. Examples and tests
use made-up data only: the repository is public.

Consumed as TypeScript source (like `@dodd/tasks`); there is no bundle step. The two generated
inputs below are committed, and `pnpm --filter @dodd/ui build` rewrites them.

| Entry | What it gives |
| --- | --- |
| `@dodd/ui/tokens.css` | Every token as a `--dodd-*` custom property on `:root` (Dodd Carbon v2, dark only): colour, type, spacing, radius, border, focus ring, motion, sizes. Motion collapses to 0 under `prefers-reduced-motion`. |
| `@dodd/ui/tokens` | The same values as a typed export: `cssVariables`, `tokens`, `cssVar("color-canvas")`. |
| `@dodd/ui/icons/react` | `<Icon name="search" size={16} />`: size 16 or 20, 1.5 px stroke at both, `currentColor`, hidden from assistive technology unless `label` is set. |
| `@dodd/ui/icons` | `iconSvg(name, { size, label })`: the same icon as an inline SVG string, with no React import, for the View Kit. |
| `@dodd/ui/status`, `@dodd/ui/status/html` | `<Status kind="done" />` and `statusHtml("done")`: glyph and word, coloured text, no fill. Parts: `glyph`, `label`. Style with `@dodd/ui/status.css` (knobs `--status-gap`, `--status-glyph-size`). The React and plain outputs are byte-identical; the self-test checks it. |

Kinds: `todo`, `running`, `waiting`, `late`, `done`, `failed`, `blocked`, `skipped`. They are Dodd's
own drawings (`src/status/glyphs.ts`), not pack icons, and the glyph is hidden from assistive
technology because the visible word names the status.

## Tokens

`src/tokens/tokens.json` is the only source. `scripts/build-tokens.mjs` writes `tokens.css` and
`tokens.ts` from it (an alias such as `"{color.emerald}"` becomes `var(--dodd-color-emerald)`).
Never edit the outputs; the self-test fails when they differ from the source.

## Icons: how to add one

1. Add the Tabler outline name to `scripts/icon-subset.json` (`d36` for the design direction's
   map, `extra` for other approved uses). Browse names at tabler.io/icons.
2. Run `pnpm --filter @dodd/ui build`. `scripts/vendor-icons.mjs` copies the drawing from the
   pinned `@tabler/icons` devDependency into `src/icons/data.generated.ts` and refuses a name that
   is missing or a drawing with anything beyond plain shapes (no script, link, style or external
   reference).
3. Commit the regenerated file. To move to a newer Tabler release, change the exact pin in
   `package.json`, install, rebuild and review the diff.

There is no runtime icon package and no CDN: the shapes are plain data in this package.

## Licence

The icon drawings are from [Tabler Icons](https://github.com/tabler/tabler-icons), MIT licensed.
The licence text is kept in `vendor/tabler/LICENSE` and must travel with any copy of the
drawings, including bundled output. The status glyphs, tokens and components are Dodd's own (MIT,
like the rest of this repository).

## Checks

```bash
pnpm --filter @dodd/ui selftest     # token parity, D36 icons, React = plain output, Status
pnpm --filter @dodd/ui typecheck
pnpm --filter @dodd/ui check:generated   # generated files match their sources
```
