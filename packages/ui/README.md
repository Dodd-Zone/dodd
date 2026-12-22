# @dodd/ui

The Dodd component library: one package that the dashboard (React) and the View Kit (plain
elements for sandboxed project reports and apps) both build from, so they share tokens, CSS and
`data-part` names. Its home is this package so neither host owns the components (decisions D31 and
D32 in the redesign plan). It holds the
design tokens, a vendored Tabler icon subset, the eight status glyphs with a `Status` component, and the
first action components. More land here as they are approved. Examples and tests
use made-up data only: the repository is public.

**Fonts.** Nothing here ships an `@font-face`. The host app or document must load Space Grotesk,
Inter and JetBrains Mono itself; the tokens name them with system fallbacks.

Consumed as TypeScript source (like `@dodd/tasks`); there is no bundle step. The two generated
inputs below are committed, and `pnpm --filter @dodd/ui build` rewrites them.

| Entry | What it gives |
| --- | --- |
| `@dodd/ui/tokens.css` | Every token as a `--dodd-*` custom property on `:root` (Dodd Carbon v2, dark only): colour, type, spacing, radius, border, focus ring, motion, sizes. Motion collapses to 0 under `prefers-reduced-motion`. |
| `@dodd/ui/tokens` | The same values as a typed export: `cssVariables`, `tokens`, `cssVar("color-canvas")`. |
| `@dodd/ui/icons/react` | `<Icon name="search" size={16} />`: size 16 or 20 (anything else throws), 1.5 px stroke at both, `currentColor`, hidden from assistive technology unless `label` has text. Names are Tabler names; semantic aliases (such as `review`) may be added later. |
| `@dodd/ui/icons` | `iconSvg(name, { size, label })`: the same icon as an inline SVG string, with no React import, for the View Kit. |
| `@dodd/ui/status`, `@dodd/ui/status/html` | `<Status kind="done" />` and `statusHtml("done")`: glyph and word, coloured text, no fill. Parts: `glyph`, `label`. Style with `@dodd/ui/status.css` (knobs `--status-gap`, `--status-glyph-size`). The React and plain outputs are byte-identical; the self-test checks it. |
| `@dodd/ui/focus.css` | The one keyboard focus style: class `dodd-focus` on the focusable element draws a 2px emerald outline at 2px offset on `:focus-visible` only, in a system colour under forced colours. Needs `tokens.css`. |
| `@dodd/ui/button`, `@dodd/ui/button.css` | `<Button variant="primary">Save</Button>` (React only). See "Action components". |
| `@dodd/ui/text-link`, `@dodd/ui/text-link/html`, `@dodd/ui/text-link.css` | `<TextLink href="/tasks" label="All upcoming" kind="more" />` and `textLinkHtml({ … })`, byte-identical like Status. |
| `@dodd/ui/tooltip`, `@dodd/ui/tooltip.css` | `<Tooltip text="Close panel">` around one control (React only). |
| `@dodd/ui/field`, `/text-field`, `/search-field`, `/choice`, `/choice-chips`, `/switch` | The input components, each with its `.css`; `/search-field/html` is the plain form. See "Inputs". |

In a container that clips its children (`overflow: hidden` or a scroller), draw the focus ring inset: set `--dodd-focus-offset: -2px` on that container.
An emerald-filled control (a primary button) is the exception, because an inset emerald ring vanishes on it: give the container padding so the
ring stays outside, or set `--dodd-focus-color: var(--dodd-color-on-emerald)` on the control.

`kind` is the glyph set, one glyph per status on every page (decision D33): `todo`, `running`,
`waiting`, `late`, `done`, `failed`, `blocked`, `skipped`. A later `tone` mapping (healthy,
attention, off, protected, unknown) will map custom labels onto these glyphs; it is not part of
this package yet. The glyphs are Dodd's own drawings (`src/status/glyphs.ts`), not pack icons.
The glyph is hidden from assistive technology because the visible word names the status; a blank
`label` keeps the default word, so a status never has an empty name.

## Action components

Each one follows the same contract: colours from tokens only, documented knobs (CSS variables a host may
set), stable `data-part` names, values in and events out. Addresses, data and permissions come from the
host. On a phone (at most 760px wide, or a coarse pointer) every target is at least 44px high.

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Button** | `variant` (`primary`, one per screen; `secondary`, the default; `quiet`; `destructive`), `icon`, `label`, `size="phone"` for 44px everywhere, `busy` with `busyLabel`, `disabledReason`; the rest goes to the `<button>`, `className` to the wrapper | `--button-height`, `--button-padding`, `--button-gap` | `control`, `content`, `label`, `busy`, `reason`, `tip` |
| **Text link** | `href`, `label`, `kind` (`inline`, `external`, `page`, `filter` with `count`, `more`), `as` for the host's router link | `--link-gap` | `label`, `count` |
| **Tooltip** | `text`, `side`, `align`, one control as the child | `--tooltip-max-width` | `tip` |

- An icon-only button needs a `label`: leaving it out is a type error, and a blank one throws. It is the accessible name and the tooltip.
- There is no plain `disabled`. `disabledReason` disables the button and shows why in text under it. A busy or
  disabled button stays focusable (`aria-disabled`) and refuses the press.
- `busyLabel` reserves its width from the start, so the button does not change size when the work begins.
- A tooltip repeats what the control's name or description already says and is hidden from assistive technology. Never put
  anything in it that is said nowhere else.
- A text link takes relative, `http(s)` and `mailto` addresses. Any other one, such as `javascript:`, is drawn as text without a link.
- `inline` and `external` links keep the line height of their sentence; the other kinds stand alone and are 44px targets on a phone.

`src/examples/actions.tsx` has one example per variant and state. The self-test, the browser tests
(`apps/control-plane/e2e/specs/20-ui-actions.spec.mjs`) and the examples page use the same list:
`pnpm --filter @dodd/ui examples <file.html>` writes the page as one file.

## Inputs

The same contract. A **Field** gives one input its label, help and error; the inputs inside take them by themselves, ids included.

```tsx
<Field label="Project key" help="Used in task IDs." error={error} required>
  <TextField mono name="key" value={key} onChange={(e) => setKey(e.target.value)} />
</Field>
<Field label="Owner" group>
  <ChoiceChips options={owners} value={owner} onValueChange={setOwner} />
</Field>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Field** | `label`, `help`, `error`, `required`, `group`, `controlId` | `--field-gap` | `label`, `required`, `help`, `error` |
| **TextField**, **Textarea** (`text-field.css`) | `mono`, and every prop of the `<input>` or `<textarea>` | `--input-height`, `--input-padding` | `control` |
| **SearchField** (also `searchFieldHtml`) | `label`, `placeholder`, `results` (a count), and every prop of the `<input>` | `--search-gap`, `--input-height` | `control`, `results`, `clear`, `button`, `tip` |
| **Checkbox**, **CheckboxGroup**, **RadioGroup** (`choice.css`) | Checkbox: `label` and every prop of the `<input>`. RadioGroup: as Choice chips | `--choice-gap` | `box`, `control`, `label` |
| **ChoiceChips** | `options` (`value`, `label`, `disabled`), `value` or `defaultValue`, `onValueChange`, `name`, `disabled` | `--chips-gap`, `--chips-height` | `box`, `control`, `label` |
| **Switch** | `label`, `disabledReason`, with `checked` also `busy`, `busyLabel` and `error`, and every other prop of the `<input>` | `--switch-gap` | `target`, `control`, `state`, `on`, `off`, `busy`, `error`, `reason` |

- Every input is a native one: `name`, form submit, `ref`, `value` and `defaultValue` (`checked` and `defaultChecked`) work as in React.
  Radio group and Choice chips take a `value` of `null` for "nothing chosen"; without a `name` they post nothing.
- Two groups with the same `name` in one form are one group to the browser: choosing in one clears the other.
- After a form reset, a controlled Switch, Checkbox or Radio group shows its first state until the host renders again: reset the host's state too.
- An uncontrolled group keeps its choice while other options come and go. When the chosen option itself goes, nothing is chosen; when the option
  of `defaultValue` comes back, it is chosen again. A choice that has to outlive its option belongs to the host (`value`).
- An input without a Field needs an `aria-label` (Search field and Switch have `label` for it). One that nothing names throws;
  a name that is passed but blank gives "Unnamed field".
- `group` on a Field is for a RadioGroup, ChoiceChips or CheckboxGroup. A Checkbox has its own label.
- An error has one live region, in the Field or in the Switch, so it is announced once. Keep the same words while it stays the same error.
- **Search field:** Escape empties it and is then handled (`defaultPrevented`); in an empty field it goes on to the dialog around it. In the
  plain form the host's script does the filtering and clears the input when the `button` part is pressed; showing and hiding the button is CSS.
- A dialog around any input must check `isComposing` on Escape: that Escape ends an input method's word, and no input handles it.
- **Switch:** with `checked` it shows the host's state, also after an error. The host sets `busy` while it saves, then the new `checked`, or
  `error` with the old one. Without `checked` it is a plain input of a form, and the types refuse `busy` and `error`. There is no plain
  `disabled`; a blank reason from data becomes "Cannot be changed here".
- Load `text-field.css` with `search-field.css`, and `button.css` with `switch.css` (its spinner).

`src/examples/inputs.tsx` has the examples, `src/inputs.selftest.ts` the self-test and `apps/control-plane/e2e/specs/23-ui-inputs.spec.mjs` the browser tests.

## Tokens

`src/tokens/tokens.json` is the only source. `scripts/build-tokens.mjs` writes `tokens.css` and
`tokens.ts` from it (an alias such as `"{color.emerald}"` becomes `var(--dodd-color-emerald)`).
Never edit the outputs; the self-test fails when they differ from the source. A missing alias
target, an alias cycle or a non-string value stops the build with a message naming the token.
A value is written into CSS, so a blank one, or one holding `;`, `{`, `}`, `<`, `>`, `!`, `\`, `/*`, `url(`, `var(`
(name another token as an `{alias}`), a control character, unbalanced parentheses or brackets, or a quote
outside a `"Family Name"` is refused. A key may
hold only `a-z`, `0-9`, `.` and `-` in words, and two tokens that end up with one `--dodd-*` name (a dotted
key beside nested keys, or `a.b` beside `a-b`) stop the build naming both. A `tokens.json` that is not valid
JSON stops it naming the file.
`.gitattributes` keeps the generated text files LF on every checkout (they are compared byte for byte);
`text=auto` leaves any binary file, such as a font or an image, untouched.

### Surfaces, outline and tints

| Token (`--dodd-color-…`) | Use |
| --- | --- |
| `emerald-hover` | An emerald fill under the pointer (the primary button). Not a text colour. |
| `hover` | A row or an unfilled control under the pointer: subtler than `selected`, with no bar. A control filled with `raised` uses `selected` on hover. |
| `outline` | A control's edge and state indicators: at least 3:1 on every ground. `separator` stays decorative. |
| `tint-emerald`, `-amber`, `-coral`, `-blue`, `-violet` | The fill behind a notice, row or block of that meaning. |

The self-test computes contrast for every text colour on `canvas`, `sidebar`, `surface`, `raised`,
`hover` and `selected`, and on every tint, and fails under 4.5:1.

## Icons: how to add one

1. Add the Tabler outline name to `scripts/icon-subset.json` (`d36` for the design direction's
   map, `extra` for other approved uses). Browse names at tabler.io/icons. A name is lower-case words
   joined by dashes (`^[a-z0-9]+(-[a-z0-9]+)*$`); anything else, such as `__proto__`, is refused.
   No bare arrow icons (`arrow-up`, `arrow-down`, `arrow-up-right`, `arrow-left`) and no `maximize`:
   the script refuses a name with the word `arrow`, `arrows` or `maximize` anywhere (`circle-arrow-up`) that is not on the allow list in
   `vendor-icons.mjs` (`arrow-bar-to-down`, `arrows-maximize`). The D36 map names
   `arrows-maximize`, `external-link`, `chevron-left`, `trending-up`, `trending-down`, `sort-ascending`
   and `sort-descending` instead (owner, 2026-12-21).
2. Run `pnpm --filter @dodd/ui build`. `scripts/vendor-icons.mjs` copies the drawing from the
   pinned `@tabler/icons` devDependency into `src/icons/data.generated.ts`. It names the package when it
   is not installed and the file when a JSON input is malformed, and refuses a missing
   name and any file whose root `<svg>` is not the standard 24-grid outline root, or that holds
   anything but plain shapes with known, non-repeated attributes (no script, link, style or
   external reference).
3. Commit the regenerated files. To move to a newer Tabler release, change the exact pin in
   `package.json`, install, rebuild and review the diff.

There is no runtime icon package and no CDN: the shapes are plain data in this package.

## Licence

The icon drawings are from [Tabler Icons](https://github.com/tabler/tabler-icons), MIT licensed.
The licence text is kept in `vendor/tabler/LICENSE` and must travel with any copy of the
drawings, including bundled output. The status glyphs, tokens and components are Dodd's own (MIT,
like the rest of this repository).

## Checks

```bash
pnpm --filter @dodd/ui selftest     # token parity, contrast, focus style, D36 icons, React = plain output, components, rejection paths
pnpm --filter @dodd/ui typecheck
pnpm --filter @dodd/ui check:generated   # generated files match their sources
```
