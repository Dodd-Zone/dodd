# @dodd/ui

The Dodd component library: one package that the dashboard (React) and the View Kit (plain
elements for sandboxed project reports and apps) both build from, so they share tokens, CSS and
`data-part` names. Its home is this package so neither host owns the components (decisions D31 and
D32 in the redesign plan). It holds the
design tokens, a vendored Tabler icon subset, the eight status glyphs with a `Status` component, the status, label,
number and chart components, and the action components. More land here as they are approved. Examples and tests
use made-up data only: the repository is public.

**Fonts.** Nothing here ships an `@font-face`. The host app or document must load Space Grotesk,
Inter and JetBrains Mono itself; the tokens name them with system fallbacks.

Consumed as TypeScript source (like `@dodd/tasks`); there is no bundle step. The dashboard lists the package in
`transpilePackages` and imports `tokens.css` and the CSS of each component it uses in `app/globals.css`: a component
needs the CSS files named at the top of its own (Metric needs `focus.css` and `sparkline.css`). The two generated
inputs below are committed, and `pnpm --filter @dodd/ui build` rewrites them.

React components come from `@dodd/ui`. The table names them by folder: `tag` has its stylesheet at `@dodd/ui/tag.css` and its plain form, where there is one, at
`@dodd/ui/tag/html`.

| Entry | What it gives |
| --- | --- |
| `@dodd/ui/tokens.css` | Every token as a `--dodd-*` custom property on `:root` (Dodd Carbon v2, dark only): colour, type, spacing, radius, border, focus ring, motion, sizes. Motion collapses to 0 under `prefers-reduced-motion`. |
| `@dodd/ui/tokens` | The same values as a typed export: `cssVariables`, `tokens`, `cssVar("color-canvas")`. |
| `@dodd/ui/icons/react` | `<Icon name="search" size={16} />`: size 16 or 20 (anything else throws), 1.5 px stroke at both, `currentColor`, hidden from assistive technology unless `label` has text. Names are Tabler names; semantic aliases (such as `review`) may be added later. |
| `@dodd/ui/icons` | `iconSvg(name, { size, label })`: the same icon as an inline SVG string, with no React import, for the View Kit. |
| `status`, `status/html` | `<Status kind="done" />` and `statusHtml("done")`: glyph and word, coloured text, no fill. Parts: `glyph`, `label`. Style with `@dodd/ui/status.css` (knobs `--status-gap`, `--status-glyph-size`). The React and plain outputs are byte-identical; the self-test checks it. |
| `count-badge`, `key`, `tag`, `owner-mark`, `working-now`, `risk-mark`, `time` | The status and label components, each with its `.css`; `/key/html`, `/tag/html` and `/time/html` are the plain forms. See "Status and labels". |
| `metric`, `sparkline`, `value-widget`, `progress`, `steps` | The number components, each with its `.css` and its plain form (`/metric/html`). See "Numbers". |
| `run-dots`, `health-strip`, `flow-chart` | The chart components, each with its `.css`; `/flow-chart/html` is the plain form. See "Charts". |
| `row`, `row/html`, `row.css` | `<RowList>` with `<Row>` or a preset in it, and `rowListHtml({ … })`. See "Rows and lists". |
| `disclosure`, `disclosure/html`, `disclosure.css` | `<Disclosure>`, its preset `<GroupHeader>`, and their plain forms. See "Rows and lists". |
| `board`, `board.css` | `<Board columns={…} cards={…} onMove={…} />`: cards in columns, one for each status (React only). See "Boards". |
| `@dodd/ui/focus.css` | The one keyboard focus style: class `dodd-focus` on the focusable element draws a 2px emerald outline at 2px offset on `:focus-visible` only, in a system colour under forced colours. Needs `tokens.css`. |
| `button`, `button.css` | `<Button variant="primary">Save</Button>` (React only). See "Action components". |
| `text-link`, `text-link/html`, `text-link.css` | `<TextLink href="/tasks" label="All upcoming" kind="more" />` and `textLinkHtml({ … })`, byte-identical like Status. |
| `tooltip`, `tooltip.css` | `<Tooltip text="Close panel">` around one control (React only). |
| `copy`, `copy/html`, `copy.css` | `<CopyButton value={command} label="Copy command" />` and `copyButtonHtml({ … })`. |
| `path`, `path/html`, `path.css` | `<Path path={file} />`, `pathHtml({ … })` and `shortenPath(path)`. |
| `menu`, `menu.css` | `<Menu items={…} onSelect={…} />` (React only). |
| `confirm`, `confirm.css` | `<InlineConfirm question="…" confirmLabel="Run" trigger={<Button>Run now</Button>} onConfirm={…} />` (React only). |
| `field`, `text-field`, `search-field`, `choice`, `choice-chips`, `switch` | The input components, each with its `.css`; `/search-field/html` is the plain form. See "Inputs". |
| `select`, `multi-select`, `combobox` | The inputs that open a list, with `select.css` and `combobox.css`. See "Inputs that open a list". |
| `date-picker`, `time-picker` | A day and a time, typed or picked, each with its `.css` and with `combobox.css`. See "Dates and times". |
| `path-picker` | A file or a folder by its path, with `path-picker.css`. See "Paths". |
| `colour-field`, `editable-collection` | A colour, and a list of things in an order of their own, each with its `.css`. See "Colours and collections". |
| `schedule-editor` | When something runs, with `schedule-editor.css`. See "Schedules". |
| `sheet`, `sheet.css` | What a phone opens over the page. `useCloseRequest` (Back for what is open) and `usePhone` come from `@dodd/ui`. See "Sheets, and Back on a phone". |
| `dialog`, `dialog.css` | A modal for one task: in the middle of a wide window, at the lower edge of a phone. It is a `Sheet` (with `sheet.css`) and takes a `footer`. |
| `FileButton` | `<FileButton accept="image/png" inputLabel="Image file" onFile={pick}>Upload image</FileButton>`: a `Button` that opens the file chooser. |
| `toast`, `inline-alert`, `freshness`, `form-section`, `save-bar` | The feedback and form components, each with its `.css`; `/inline-alert/html` and `/freshness/html` are the plain forms. See "Feedback and forms". |
| `document`, `code-block` | The reading components, each with its `.css`; `/document/html` and `/code-block/html` are the plain forms. See "Reading". |

In a container that clips its children (`overflow: hidden` or a scroller), draw the focus ring inset: set `--dodd-focus-offset: -2px` on that container.
An emerald-filled control (a primary button) is the exception, because an inset emerald ring vanishes on it: give the container padding so the
ring stays outside, or set `--dodd-focus-color: var(--dodd-color-on-emerald)` on the control.

`kind` is the glyph set, one glyph per status on every page (decision D33): `todo`, `running`,
`waiting`, `late`, `done`, `failed`, `blocked`, `skipped`. `kind` also takes a tone: `healthy` (the check), `active` (the small dot, in emerald),
`attention` (the circle with an exclamation, never a triangle), `off` (the dashed circle), `protected` (Tabler's lock) and
`unknown` (a drawn question mark in the ring). The eight glyphs are Dodd's own drawings (`src/status/glyphs.ts`), not pack icons, and stay the only ones.
The glyph is hidden from assistive technology because the visible word names the status; a blank
`label` keeps the default word, so a status never has an empty name.

A label that comes from data goes through `statusOf(label, map?)`: `<Status {...statusOf(item.state)} />`. It knows the
design's words (Applied, Approved, Answered, Kept, Sent as an issue, Rejected, Withdrawn, On, Active, Complete, Success, Open, Returned, Doing, Dropped, On track, Quiet), `map` adds
or replaces words for one place, any other word is neutral (the hollow circle) with its own text, and a missing value is "Unknown".
It never throws; `Status` itself refuses a `kind` that does not exist.

## Adding a component

A component lives in its own folder, `src/<name>/`, is exported from `src/index.ts` and needs no line in `package.json`:

| File | Entry |
|---|---|
| `src/<name>/<Name>.tsx`: the React component | `@dodd/ui` |
| `src/<name>/<name>.css` | `@dodd/ui/<name>.css` |
| `src/<name>/html.ts`: the plain form, if there is one | `@dodd/ui/<name>/html` |

Every other file is internal.
A component is also named in `CSS` in
`scripts/examples-page.mjs` and in `COMPONENT_CSS` in `src/ui.selftest.ts`.

## Status and labels

The same contract as the action components below. A prop with a fixed set of values refuses any other one. Text, numbers and times
from data never throw: one that is missing or unreadable is "–" or says that it is unknown.

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Count badge** (React only) | `count`, `label` (what is counted, for assistive technology), `partial` ("12+"), `max` (99 draws 120 as "99+"), `tone` (`amber`, `coral`) | `--count-badge-padding` | `value`, `name` |
| **Key** | `value` (missing: "–") | `--key-width` | none |
| **Tag** | `label`, `kind` (`label`, `kind`, `source`, `runner`, `priority`), `note` ("spends tokens") | `--tag-width` | `label`, `note` |
| **Owner mark** (React only) | `owner` (`me`, and `ai` or `agent`; anything else is "Unknown owner"), `readOnly` | `--owner-mark-gap` | `label` |
| **Working now** (React only) | `startedAt`, `finishedAt`, `href`, `now`, `timeZone`, `as`, `of` | `--working-now-gap` | `glyph`, `label` |
| **Risk mark** (React only) | `risk` (`public`, `posted`, `outside`) | `--risk-mark-gap` | `label` |
| **Time** | `value`, `now`, `timeZone`, `format`, `exact` | `--time-height` | `control`, `text`, `exact`, `tip` |

- A count badge is only for things that need the owner. Zero draws nothing; a count that could not be read is "–", never 0.
- The coral of a badge does not say "failed" to everybody. Put that word, or "waiting", in the text near the badge.
- **Working now** takes the whole record of a session. Without a `finishedAt` it is active; when the start is missing, unreadable, ahead of now or
  after the end, it says "Session state unknown".
- `--key-width` and `--tag-width`, set on a list, give its leading keys or tags one width so the titles line up. A longer one still grows.
- **Time** takes a plain date (`2026-12-24`, the same day in every zone) or a moment (a `Date`, epoch milliseconds, or an ISO string with
  its offset, `+04:00` or `+0400`). A string with a clock time and no offset is unreadable, because it would mean another moment on another machine. The
  host passes `now` and `timeZone`, so the server and the browser say the same. A value, `now` or zone that can't be read shows "–", named "Time unknown".

| `format` | Says |
| --- | --- |
| `relative` | "just now", "12 min ago", "3h ago", "yesterday", "5 days ago", "3 weeks ago", "in 18 min", "tomorrow", "in 3 days" |
| `ago` | Like `relative`, for what has happened. Up to five minutes ahead is "just now", because two clocks never quite agree; further ahead is unknown |
| `due` | "Today", "Tomorrow", "in 3 days", and in amber "3 days overdue", or "2h overdue" when a clock time has passed |
| `agenda` | "Today", "Tomorrow" in amber, "Thu 24 Dec", "3 days overdue" in amber |
| `date` | "24 Dec", with the year outside the current one |
| `clock` | "today 03:00", "tomorrow 03:00", "28 Dec 08:00", and "in 18 min" for less than an hour ahead |
| `waited` | "waited 2 days", "waited 5h"; more than five minutes ahead is unknown |

- Under 24 hours a time is counted in hours, after that in calendar days of `timeZone`.
- The text is a control: hover, keyboard focus, a press and a tap show the exact time, which is also in its accessible name. Inside a link or
  a button set `exact={false}`; there is no control either where the text already is the exact time.
- `exact="row"` is for a time in a **Row**: the text as with `false`, and a tip with the exact time that the row shows. See "Rows and lists".
- `timeWords` and `elapsed` give the same words as text, for a sentence.

## Numbers

All five are in React and in plain HTML. None of them is a tab stop of its own: only a Metric, and a Progress bar with an `href`, is one link.

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Metric** | `label`, `value`, `href`, `tone`, `change` (`by`, `amount`, `since`), `better` (`up`, `down`), `note`, `history`, `stale`, `loading`, `layout` (`card`, `line`), `as` | `--metric-padding` | `label`, `figure`, `value`, `trend`, `since`, `spoken`, `state`, `note` |
| **Sparkline** | `values` (one a day, oldest first), `label`, `tone`, `loading` | `--sparkline-width`, `--sparkline-height` | `line`, `dot`, `end`, `empty` |
| **Value widget** | `label`, `value`, `unit`, `asOf`, `state` (`ok`, `loading`, `none` for "No value yet", `invalid`, `revoked`), `status` (`kind`, `label`) | `--value-widget-padding` | `head`, `label`, `value`, `as-of`, `state` |
| **Progress bar** | `label`, `total`, `done`, `running`, `waiting`, `blocked`, `showLabel`, `figure` (`fraction`, `percent`, `of` for "5 of 8"), `legend`, `href`, `as` | `--progress-label-width`, `--progress-figure-width`, `--progress-figure-align` | `label`, `bar`, `segment`, `figure`, `spoken`, `legend`, `entry` |
| **Steps** | `label`, `steps`, `current` (an index) | `--steps-gap` | `step`, `glyph`, `name`, `spoken` |

- The host counts, picks the `tone`, builds the address and formats the number: `1204118` is shown as it is, `"1 204 118"` too.
- The arrow and the words of a change are emerald when it is for the better and grey when it is for the worse or `better` is not given, whatever the `tone` of the metric.
- With `better`, a metric calls its change better or worse. Those words are for a screen reader only, as on the approved sheet; on screen, "lower is better"
  leads the note where that is so.
- A metric without a change or a history is a plain linked count; `layout="card"` keeps it a card in a row of cards. The Overview
  always passes `layout="card"`: its row then looks the same on a day without any history. A line shows the change and the note, but never draws the history.
- Pass `history="loading"` while only the history is read: the card keeps the room of its line. Give a change its `amount` ("2 points") when the number has
  a unit or is rounded; `by` alone says which way it went.
- A number that is missing or can't be read is "–" and "unavailable", never 0, and has no change or line beside it. `stale` (the time it was last read, as for Time)
  greys the number and says so, also when that time can't be read.
- A sparkline names its lowest, highest and latest number, how old the latest is, and how many days have no number. Such a day is a gap, and a day alone a dot. Without data and while loading, the box keeps its size.
- A value widget draws its value in the `ok` state only, so a revoked value is not in the page any more. An `asOf` that can't be read is "as of an unknown time".
- A progress bar always shows its number, because the empty part of the bar is faint on purpose. Percentages are rounded down. A count left out is 0; one
  that is not a whole number, or parts that exceed the total, make the bar unavailable. Turn `legend` on when something is blocked: without it, only the colour of the
  bar and the words for a screen reader say so.
- Steps marks no stage as done unless `current` is a whole number from -1 to the number of stages.

## Charts

Only links in them are tab stops. Everything drawn has its text: run dots are named by a sentence, and the flow chart holds a list of its days for a screen reader.

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Run dots** (React only) | `runs` (oldest first: `ok`, `failed`, `degraded`, `running`, `skipped`, `unknown`), `label`, `dense`, `loading` | `--run-dots-size`, `--run-dots-gap` | `dot`, `empty` |
| **Health strip** (React only) | `label`, `lines` (`name`, `state`, `text`, `detail`, `href`, `runs`), `as` | `--health-strip-padding` | `source`, `glyph`, `text`, `spoken`, `end`, `detail`, `below` |
| **Flow chart** | `label`, `days` (`date`, `opened`, `closed`), `openedHref`, `closedHref`, `now`, `timeZone`, `loading`, `as` | `--flow-chart-height`, `--flow-chart-padding`, `--flow-chart-bar`, `--flow-chart-gap` | `head`, `totals`, `total`, `period`, `legend`, `entry`, `swatch`, `body`, `axis`, `plot`, `line`, `bar`, `missing`, `empty`, `dates`, `list` |

- A run that never started, or was refused, is `skipped`. A state the component does not know is drawn as a dash and called unknown; it never counts as ok.
  Use `dense` for a day or more of runs: the text then counts them ("47 runs: 46 ok, 1 failed"). `runs={null}` is "Runs unavailable", an empty list "No runs yet".
  A short row is read out from the oldest to the newest run, and says so.
- A health line without a `state` or with one the component does not know, an empty line and a strip without lines are unavailable, never healthy. Such a line
  says "status unavailable" before its `text`, which may be the last good answer. `loading` is a state of a line, so each keeps its place.
  With an `href` but no `detail`, the words of the line are the link.
  `recovered` is for what failed and is well since ("failed yesterday 06:06, ok since"): it has no colour, and no check beside the word "failed".
  When all is quiet, pass one line: `{ name: 'All healthy', state: 'healthy' }`.
- The flow chart is drawn for 14 days, up to 680px wide. The host gives the days, zeros included; a day with `null`, one left out between two others and one
  given twice are marked with a dash and counted in the heading ("1 without a number"); a row whose `date` can't be read is only counted there. The chart runs from the
  first to the last day given, in any order, so pass both ends. Days more than a year apart are "Numbers unavailable". Opened is an outline and closed is filled, so the two differ without colour.
- A summary of streams is no component of its own: a list of Progress bars with `showLabel` and an `href`, with one `--progress-label-width` (the example "a list of streams").

## Action components

Each one follows the same contract: colours from tokens only, documented knobs (CSS variables a host may
set), stable `data-part` names, values in and events out. Addresses, data and permissions come from the
host. On a phone (at most 760px wide, or a coarse pointer) every target is at least 44px high.

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Button** | `variant` (`primary`, one per screen; `secondary`, the default; `quiet`; `destructive`), `icon`, `label`, `size="phone"` for 44px everywhere, `busy` with `busyLabel`, `disabledReason` with `blocked`, `aria-label` for a longer name; the rest goes to the `<button>`, `className` to the wrapper | `--button-height`, `--button-padding`, `--button-gap` | `control`, `content`, `label`, `busy`, `reason`, `tip` |
| **Text link** | `href`, `label`, `kind` (`inline`, `external`, `page`, `filter` with `count` and `current`, `more`), `as` for the host's router link | `--link-gap` | `label`, `count` |
| **Tooltip** | `text`, `side`, `align`, `className`, `press` (`toggle`: a press shows and hides it), one control as the child | `--tooltip-max-width` | `tip` |
| **Copy button** | `value`, `label` (its name and tooltip), `words`, `align="end"` (plain form), `write`, `onResult`, `ref` | `--copy-size` | `control`, `label`, `words`, `glyph`, `result`, `tip`, `live` |
| **Path** | `path`, `copy={false}` for text only, `missing`, `write`, `onResult`, `ref` | `--path-height`, `--path-padding`, `--path-max-width` | `control`, `full`, `text`, `lead`, `head`, `tail`, `missing`, `icon`, `result`, `tip`, `live`, `none` |
| **Menu** | `items` (`id`, `label`, `icon`, `destructive`), `onSelect(id)`, `label`, `open`, `defaultOpen`, `onOpenChange`, `ref` (its button) | `--menu-min-width`, `--menu-item-height` | `list`, `item`, `label` |
| **Inline confirm** | `question`, `confirmLabel`, `cancelLabel`, `tone` (`plain`, `cost`, `destructive`), `layout="stacked"`, `record`, `trigger`, `className`, `busy` with `busyLabel`, `onConfirm`, `open`, `defaultOpen`, `onOpenChange` | `--confirm-gap` | `question`, `actions`, `confirm`, `cancel`, `busy` |

- An icon-only button needs a `label`: leaving it out is a type error, and a blank one throws. It is the accessible name and the tooltip.
- A text button that repeats in rows can carry a longer name, such as `aria-label="Run now, night-reconcile"` on "Run now". It must contain
  the visible text, or the button throws; while `busyLabel` shows, that is the name.
- There is no plain `disabled`. `disabledReason` disables the button and shows why in text under it. With `blocked`, for a reason that
  nobody can do anything about here, the text is amber and has a sign. A busy or
  disabled button stays focusable (`aria-disabled`) and refuses the press.
- `busyLabel` reserves its width from the start, so the button does not change size when the work begins.
- `side="right"` puts a tooltip beside its control: in a narrow column of controls, one underneath would cover the next.
- A tooltip repeats what the control's name or description already says and is hidden from assistive technology. Never put
  anything in it that is said nowhere else. One Escape closes the tip only, not the panel around it. Not so when a `Sheet`
  or `Dialog` opened with its focus on the control: nobody asked for that tip, and the first Escape is the dialog's, unless the pointer is on the control or somebody has gone to it since. A button that opens a popup
  (`aria-haspopup`), such as a menu button, gives its tip up while the popup is open; one that only stays open (`aria-expanded`), such as
  "Collapse sidebar", keeps it.
- A text link takes relative, `http(s)` and `mailto` addresses. Any other one, such as `javascript:` or a blank one, is drawn as text without a link.
  A blank `label` gives way to the address.
- `inline` and `external` links keep the line height of their sentence; the other kinds stand alone and are 44px targets on a phone.
- Copy button and Path write to the browser's clipboard unless the host passes `write`, as a sandboxed app does with its bridge.
  "Copied" and "Copy failed" are shown and announced. A clipboard that does not answer within 4 seconds has failed. In the plain form the value is in `data-copy` on the button, and the host's own
  script handles the press; the tooltip works without one.
- A copy button and a Path keep their size while they say it, so nothing beside them moves. The copy button shows the words in a box under it, in the place of its
  tooltip, so Escape goes to what is around the button. Path shows them over the end of its own line.
- In the plain form, without a script, the copy button's box starts at the button's left edge. It ends at the right edge with `align="end"`
  (`data-align="end"`), which a host sets for a button at the right end of its place; among a row's actions and in a code block's header it
  does so by itself. The box of one row stands above the next row and the next list; where two rows say it at once, the lower row can cover
  the upper one's words. A box around them that cuts off what leaves it (`overflow: hidden` or `auto`) cuts the words too.
- Path shows an ellipsis, the two folders above and the name, in the path's own separators. A path of three parts or fewer is shown
  whole (a drive, a server and `~` each count as a part). In a narrow place a name of more than 14 characters is cut in its middle and
  its last 10 stay; a right-to-left name is cut at its edge instead. The full path is the accessible name, the tooltip and what is copied.
  Control, direction and zero-width characters are shown by their code, such as `[U+202E]`; what is copied stays exact. A blank path is
  drawn as "No path".
- Menu, Copy button, Path, Inline confirm, Checkbox and Switch keep their clicks, Enter and Space to themselves, so they can sit in a clickable row. In the
  plain form the host's own script does that.
- A menu takes focus when it opens and gives it back to its button. Up, Down, Home, End, Enter, Escape and Tab work as in any menu.
  When the host closes it or removes the focused item, focus goes to the button or to a remaining item.
- An inline confirm puts focus on Cancel. When the host opens it while somebody types, focus goes to the question itself, so the next Space or Enter answers nothing.
  It ignores the pointer on its action for half a second, so a double-click on the trigger never
  confirms. The half second runs from when the question appears; a refused press does not start it again, so repeated taps confirm in the end.
  Where one confirm serves changing records, pass the record's id as `record`: an open question closes when it changes. One confirm for
  several rows also needs `key={record}` and a host that keeps which record it asks about: `open={askedFor === id}`, and on closing
  `setAskedFor((now) => (now === id ? null : now))`. With a plain yes or no, the question that goes away closes the next one too. A Side panel closes the question by itself, for its own record. Set `busy` inside `onConfirm`: the question then gives way to `busyLabel`, with nothing left to
  press. Without a `trigger` the host opens it with `open`, for example from a menu. Keep it mounted, so that focus can go back.
  One that goes away while it is open calls `onOpenChange(false)`, so the next one does not come up open.

`src/examples/actions.tsx`, `status.tsx`, `numbers.tsx` and `charts.tsx` have one example per variant and state. The self-tests, the browser tests
(`apps/control-plane/e2e/specs/20-ui-actions.spec.mjs`, `21-ui-status.spec.mjs`, `22-ui-numbers.spec.mjs`, `23-ui-charts.spec.mjs`) and the examples page use the same list;
`src/examples/cases.tsx` holds the small hosts of the browser tests, at `#cases` on that page:
`pnpm --filter @dodd/ui examples <file.html>` writes the page as one file.

A browser spec names the components it checks once, at its top: `const check = checkOn("toast", "save-bar")` from `e2e/lib/examples.mjs`. Its tests then load
only these sections (`?sections=toast,save-bar`), so a new component doesn't make them slower. A test about the whole page adds `whole: true`. A section or an
example that isn't on the page fails at once, with its name. Only `ex()` and `plain()` check that: a selector of your own, such as
`page.locator("[data-component=menu]")`, silently finds nothing when the section of that component isn't loaded.

### Link button

`<LinkButton href="/roadmaps" label="Open the roadmaps" />` and `linkButtonHtml({ … })` (`/link-button/html`) are for what goes
somewhere and must look like a button. It is a real `<a>` with the classes and parts of `Button`, styled by `button.css`; there is no CSS of its own.

| Props | Knobs | Parts |
| --- | --- | --- |
| `href`, `label`, `variant` (`secondary`, the default; `primary`; `quiet`; no `destructive`), `size` as `Button`, `icon`, `external`, `name`, `className`, `as` for the host's router link; the rest goes to the `<a>` | As **Button** | `control`, `content`, `label` |

- There is no busy state and no `disabledReason`: a link that can't be used isn't drawn.
- It takes the addresses a text link takes. Any other one leaves an `<a>` without `href` that looks disabled and can't be followed.
- `external` opens a new tab, adds the `external-link` icon and says "opens in a new tab" in the name.
- `name` is a longer accessible name. It must contain the label, or the component throws. A blank `label` gives way to the address, which is then the name.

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
| **Checkbox**, **CheckboxGroup**, **RadioGroup** (`choice.css`) | Checkbox: `label`, `tag`, `more` and every prop of the `<input>`. RadioGroup: as Choice chips; an option may have a `tag` (beside the label, part of the name) and `more` (words under it, read out after the name; no control) | `--choice-gap` | `box`, `control`, `label`, `name`, `more` |
| **ChoiceChips** | `options` (`value`, `label`, `disabled`), `value` or `defaultValue`, `onValueChange`, `name`, `disabled` | `--chips-gap`, `--chips-height` | `box`, `control`, `label` |
| **Switch** | `label`, `disabledReason`, with `checked` also `busy`, `busyLabel` and `error`, and every other prop of the `<input>` | `--switch-gap` | `target`, `control`, `state`, `on`, `off`, `busy`, `error`, `reason` |

- Every input is a native one: `name`, form submit, `ref`, `value` and `defaultValue` (`checked` and `defaultChecked`) work as in React.
  Radio group and Choice chips take a `value` of `null` for "nothing chosen"; without a `name` they post nothing.
- Two groups with the same `name` in one form are one group to the browser: choosing in one clears the other.
- After a form reset, a controlled Switch, Checkbox or Radio group shows its first state until the host renders again: reset the host's state too.
- An uncontrolled group keeps its choice while other options come and go. When the chosen option itself goes, nothing is chosen; when the option
  of `defaultValue` comes back, it is chosen again. An option of `defaultValue` that comes after somebody has picked another one does not
  replace that pick; it is what a form reset goes back to. A choice that has to outlive its option belongs to the host (`value`).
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

### Inputs that open a list

```tsx
<Select label="Status" options={statuses} value={status} onValueChange={setStatus} />
<Field label="Project"><Combobox name="project" options={projects} defaultValue={task.project} /></Field>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Select** (`select.css`) | `options` (`value`, `label`, `disabled`, `recordKey`, `hint`), `value` or `defaultValue`, `onValueChange`, `label`, `placeholder`, `name`, `loading`, `empty`, `open`, `defaultOpen`, `onOpenChange`, and every other prop of the `<button>` | `--select-max-width`, `--select-list-height`, `--input-height` | `control`, `line`, `name`, `between`, `value`, `count`, `spoken`; of the list `box`, `list`, `option`, `tick`, `key`, `text`, `hint`, `note`, `said`, and in a sheet `body` |
| **MultiSelect** (`select.css`) | the same, with a list as `value`, and `none`: the words for nothing chosen, such as "All", which are its first option then | the same | the same |
| **Combobox** (`combobox.css` and `select.css`) | the same without `label`, with `multiple`, `freeText`, and every other prop of the `<input>` | `--combobox-gap`, `--input-height` | `frame`, `chip`, `chosen`, `remove`, `control`, `spoken`, and in a sheet `search` |

- All three need `text-field.css`, `sheet.css`, `button.css` and `focus.css` too.
- **Which one:** Select for up to about ten options, Combobox for more or for records. Combobox only chooses: a text that is no option is not
  taken, and Escape or going on puts the chosen one back. Emptied, a single one is `null`; in a sheet only its "Clear" does that, which it has
  where nothing is `required`, and "Close" keeps the choice.
- A `value` of `undefined` means uncontrolled, also when it comes later. For "nothing chosen" pass `null`, or `[]` with several.
- With `freeText` a Combobox takes any text, such as a new label, and its options are suggestions: Enter, a comma (with `multiple`) or going on
  keeps it, Escape drops it. A function says what is kept (`(t) => t.replace(/^#/, '')`). A text that names an option is that option.
  **With `multiple`, Enter takes a suggestion that matches before the text itself**: "Add …" stands under it, a comma or going on takes the text. What is
  chosen already is not suggested. With one value the text comes first and a suggestion is an arrow away.
- `label` stands in the button before the value ("Status: Open", "Type · 3") and names it: use it in a toolbar. In a Field leave it out.
- `value` may be what a link brought: a Select takes a list too and names all of it, and a value that no option has is shown as it is, kept
  and posted. The next choice takes its place. An empty list is the option whose value is `''`, where there is one.
- The list is in the top layer, 4px from its control, above it when there is no room below. At 760px and less it is in a `Sheet`;
  the Combobox then has its text field there.
- The focus stays on the control, which names the active option (`aria-activedescendant`); in a sheet it is on the list or its text field. Arrows, Home, End, Page Up and Page Down move,
  Enter chooses, Space too except in a Combobox, letters find an option by its key or label, Tab goes on without choosing.
- Escape closes the list and is then handled (`defaultPrevented`): a panel or dialog that listens for it must look at that. The next one is theirs.
- It opens on a click, not on the press before it, so a second click that something else refused does not open it.
- `loading` says "Loading…" in the list and in place of a chosen value that has no name yet, never its raw id. A chosen value keeps its last name
  when a search takes its option away. A screen reader hears that options load, that there are none, and how many match.
- With a `name` a hidden native `<select>` posts the choice, and a form's own `onChange` hears of it. `form` names one that is not around it.
  The `required` of a Field is only said; on a Combobox itself the browser checks it too, also with `multiple`.
- `src/use-popover.ts` and `src/tooltip/place.ts` are what the list shares with Menu: the top layer, the place, the press outside, and Back.

`src/examples/selects.tsx` has the examples, `src/selects.selftest.ts` the self-test and `apps/control-plane/e2e/specs/28-ui-selects.spec.mjs` the browser tests.

### Sheets, and Back on a phone

Back closes what lies over the page, one thing at a time, and stays on the page. Nothing is added to the history, so a router hears nothing.

```tsx
import { useRef, useState } from 'react';
import { Button, Field, Sheet, TextField } from '@dodd/ui';
import '@dodd/ui/tokens.css';
import '@dodd/ui/focus.css';
import '@dodd/ui/button.css';
import '@dodd/ui/field.css';
import '@dodd/ui/text-field.css';
import '@dodd/ui/sheet.css';

export function AddNote({ onSave }: { onSave: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const save = () => { onSave(field.current?.value ?? ''); setOpen(false); };
  return (
    <>
      <Button onClick={() => setOpen(true)}>Add a note</Button>
      {open ? (
        <Sheet title="Add a note" start={field} onClose={() => setOpen(false)} actions={<Button variant="primary" onClick={save}>Save</Button>}>
          <Field label="Note"><TextField ref={field} /></Field>
        </Sheet>
      ) : null}
    </>
  );
}
```

A panel that is no dialog calls the hook instead: `useCloseRequest(open, () => setOpen(false))`.

| | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Sheet** (`sheet.css`, `button.css`) | `title` (its name), `onClose(press?)`, `done` ("Close"), `cross` (an × in its place, named by it; needs `tooltip.css`), `actions` (other buttons), `footer` (stays at the foot of the box while the content scrolls), `start` (a ref: what has the focus first; else the first control of the content; when it opens without a press while somebody types, only a text field given here, else the sheet itself, so that the next space presses nothing), and every other prop of the `<dialog>` | `--sheet-max-height` | `scrim`, `box`, `head`, `title`, `actions`, `body`, `foot` |

- **Which one:** `Sheet` for what a phone opens over the page. A modal `<dialog>` of your own needs neither: it hears Back as `cancel`, or as `close`
  alone when the browser no longer lets it be refused, so close your state in both. `useCloseRequest` is for everything else: a panel, a list, a popover.
- **You decide by the window's width:** a Sheet is one at every width, 1920px too. `usePhone()` is true at 760px and less; where it is false, show the same content in a `<dialog>` or a box of your own.
  Select, MultiSelect and Combobox do that by themselves.
- **Without `sheet.css`** a sheet is a bare box at the top of the page and a long list runs out of the window. A Select needs that file too and shows it only on a phone, so look there once.
- Title and buttons stay in view, the content scrolls. Presses in it do not reach a clickable row around it. A keyboard that comes does not cover the field somebody types in.
- A Sheet is open while it is rendered. `onClose` gets the press on its button or beside it; without one it was Escape or Back. The focus goes back to
  where it was. To move it somewhere else in the same step, first call `close()` on the Sheet's ref: until then the page takes no focus.
- `useCloseRequest` is about Back. Handle Escape as before and call `preventDefault`, then it does not count twice.
- A host may keep something open, for example for unsaved text. It hears of the first Back after each press, and what is typed stays. Of several in
  a row it hears until the browser no longer lets it refuse, which is the browser's decision (often at the second one); from then on Back leaves the page until the next press. So nobody is caught in it.
- Do not open a panel and a list or menu in it in the same step, such as with `defaultOpen`: the browser may count both as one, and one Back closes both. Open the inner one at the next press.
- It rests on `CloseWatcher`. A browser without it leaves the page on Back, as before, and everything else works.
- To test it, use `escapeIsBack` in `apps/control-plane/e2e/lib/device.mjs`: `page.goBack` is not Back on a phone.

`src/examples/sheets.tsx` has the examples and `apps/control-plane/e2e/specs/32-ui-sheet.spec.mjs` the browser tests.

### Dates and times

```tsx
<Field label="Due"><DatePicker value={task.due} onValueChange={saveDue} today={today} overdue={task.overdue} /></Field>
<Field label="Start"><TimePicker name="start" defaultValue="11:00" /></Field>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **DatePicker** (`date-picker.css`) | `value` or `defaultValue` ("2026-12-24", `''` for none), `onValueChange`, `today`, `overdue`, `label`, `name`, `open`, `defaultOpen`, `onOpenChange`, and every other prop of the `<input>` | `--date-picker-day`, `--input-height` | `frame`, `name`, `control`, `error`, `search`; of the calendar `calendar`, `month`, `month-name`, `days`, `week`, `weekday`, `day`, `foot` |
| **TimePicker** (`time-picker.css`) | the same without `today` and `overdue`, with `step` (minutes in the list: 5, 10, 15 or 30); a value is "14:30" | `--time-picker-height`, `--input-height` | the same without the calendar, with `clock`, `column`, `choice` |

- Both need what a Combobox needs (`combobox.css`, `select.css`, `sheet.css`, `text-field.css`, `button.css`, `focus.css`).
- A value has no zone: the day or the time that is shown is the one that is saved. Pass `today` from the server; without it, it is the day of the
  browser, which can be another one than the owner's.
- Typed, a date may be "24 Dec", "24.12.", "24/12/2026" (the day comes first), "2026-12-24", "tomorrow" or "fri". Without a year it is the first
  such day from two months ago on; the field shows the year wherever the short text would mean another day. A time may be "14:30", "1430", "9" or "2:30 pm".
- `onValueChange` comes once for each value: on Enter, on going on, or with the pick. Escape brings the last value back.
- A text that can't be read stays, with the reason under the field, and a native form is not sent with it. **The host hears nothing of it and still
  has the date from before:** a page that saves without a native form first asks `checkValidity()` of the input (its `ref`), and does not save on `false`.
  A value from data that is no date is shown as it is, with the same reason, and posted unchanged.
- There is no `min` or `max`: check the value and say it in the `error` of the Field. "Clear" is there unless the field is `required`.
- The focus stays in the field until an arrow key takes it into the calendar or the clock. There the arrows move, Home and End go to the ends of a
  week, Page Up and Page Down to another month, with Shift to another year. On a phone they are a sheet with a text field of its own.

`src/examples/dates.tsx` has the examples, `src/dates.selftest.ts` the self-test and `apps/control-plane/e2e/specs/29-ui-dates.spec.mjs` the browser tests.

### Paths

```tsx
<Field label="Folder"><PathPicker foldersOnly value={path} onValueChange={setPath} listing={listing} browseError={error} onBrowse={load} missing={gone} /></Field>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **PathPicker** (`path-picker.css`) | `value` or `defaultValue` (`''` for none), `onValueChange`, `listing` (`path`, `parent`, `entries` with `name`, `path` and `kind`, `places`, `truncated`), `onBrowse`, `browseError`, `foldersOnly`, `missing`, `name`, `open`, `defaultOpen`, `onOpenChange`, and every other prop of the `<input>` | `--input-height`, `--select-list-height` | `frame`, `control`, `missing`; the list has those of Select, and in a sheet `search` |

- It needs what a Combobox needs. It reads nothing itself: `onBrowse` asks for a folder (without one, for the first place), and the host answers
  with a new `listing` or a `browseError`. Give it only the answer to the last question. Until then it says "Loading…", and nothing of the
  folder before can be taken.
- A folder opens and the list stays; "Use this folder" takes the one that is shown. A path that is typed or pasted goes to its folder. Enter takes
  what it names there, a folder too (a press on the folder opens it), **else the first entry that matches**: "Use …" stands under those.
  Going on keeps the typed path itself, also when nobody could list it. The host checks it.
- A folder that was only opened is not taken, and a word without a separator only looks for something. Escape brings the chosen path back.

`src/examples/paths.tsx` has the examples, `src/paths.selftest.ts` the self-test and `apps/control-plane/e2e/specs/30-ui-paths.spec.mjs` the browser tests.

### Colours and collections

```tsx
<Field label="Colour"><ColourField value={colour} onValueChange={setColour} /></Field>
<EditableCollection label="Statuses" noun="status" items={statuses} removed={trash} onAdd={add} onRename={rename} onMove={move} onRemove={remove} onRestore={restore} />
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **ColourField** (`colour-field.css`) | `value` or `defaultValue` ("#3DDC97", `''` for none), `onValueChange`, `name`, and every other prop of the `<input>` | `--input-height` | `frame`, `sample`, `control`, `error` |
| **EditableCollection** (`editable-collection.css`) | `label`, `noun`, `items` (`id`, `name`, `fields`, `usedBy`, `usedHref`, `replacement`, `error`), `removed`, `onAdd`, `onRename`, `onMove`, `onRemove`, `onRestore`, `noReplacement`, `as`, `headingLevel`, `hideLabel` | `--collection-name-width` | `head`, `title`, `items`, `item`, `line`, `handle`, `name`, `fields`, `error`, `replace`, `used`, `choice`, `empty`, `removed`, `spoken` |

- **ColourField** works like the date and the time: it reads "3ddc97" and "#3d9" too and writes them in one way.
- **EditableCollection** keeps nothing. Each change goes to the host, which gives back the new `items`; leave a handler out and its control is gone.
  A row is moved with its handle: the arrow keys, Home and End, or a drag. Its new place is announced.
- An item with `usedBy` is removed only with a replacement (`onRemove(id, replacement)`). A host that saves later leaves it in the list with its
  `replacement`; Keep then calls `onRestore`. One that takes the place of another is in use too. When it goes itself, the first one shows the
  end of the chain: on saving, follow `replacement` until you reach one that stays. Names that are blank or used twice are the host's to find: set the `error` of the item.

`src/examples/fields.tsx` has the examples, `src/fields.selftest.ts` the self-test and `apps/control-plane/e2e/specs/31-ui-fields.spec.mjs` the browser tests.

### Schedules

```tsx
<ScheduleEditor label={job.name} cron={job.cron} timezone={job.timezone} localTimezone={zone} now={now} describe={describeCron} onSave={save} />
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **ScheduleEditor** (`schedule-editor.css`) | `label`, `cron`, `timezone`, `localTimezone`, `now`, `timezones`, `onTimezoneChange`, `next`, `describe`, `validate`, `onSave`, `onReset`, `onDirtyChange`, `open`, `defaultOpen`, `onOpenChange` | `--schedule-max-width` | `line`, `code`, `box`, `choices`, `mode`, `time`, `expression`, `days`, `day`, `zone`, `words`, `error`, `actions` |

- **ScheduleEditor** makes an hourly, daily, weekday or weekly schedule by choices. Any other expression stays as it is: `describe` gives its words, and
  without them the expression itself is shown. `validate` says what is wrong with one that was typed.
- The clock is named beside the schedule: "local time (UTC+4)", or the place of `timezone` when it is not `localTimezone`, which the closed line says
  too. With `timezones` another one can be chosen: `onTimezoneChange` tells it at once, `onSave(cron, timezone)` saves both. Until then
  `timezone` stays the saved one, or Cancel would leave the chosen one on the page.
- With another `label`, `cron` or `timezone` from the host the changes that are not saved are dropped, so one editor can serve every job. Two jobs
  with the same label and schedule need a `key`.
- `onSave` and `onReset` may return a promise: the editor closes when it is fulfilled, and stays open with the message of its error when it is not,
  or with what somebody changed in the meantime. Leave `onReset` out while the default is in use. `onDirtyChange` tells whether it holds a
  schedule that is not saved.

`src/examples/schedules.tsx` has the examples, `src/schedule.selftest.ts` the self-test and `apps/control-plane/e2e/specs/33-ui-schedule.spec.mjs` the browser tests.

## Rows and lists

The same contract. Every list of records is a **RowList** of **Row**s: one row for every kind, and a preset only fills its slots.

```tsx
<GroupHeader label="ATLAS" mono count={9} level={2} progress={{ total: 13, done: 4 }}>
  <RowList label="Tasks of ATLAS" layout="task">
    {tasks.map((t) => <TaskRow key={t.id} recordKey={t.id} title={t.title} href={t.href} owner={t.owner} due={t.due} priority={t.priority} status={t.status} now={now} timeZone={zone} as={Link} />)}
  </RowList>
</GroupHeader>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Row** (also in `rowListHtml`) | `title`, `href`, `recordKey`, `lead`, `tags`, `note`, `progress`, `meta` (a list, at most 8), `status`, `actions`, `selected`, `readOnly`, `fault`, `linkProps`, `as` | `--row-min-height`, `--row-title-lines` | `lead`, `key`, `main`, `title`, `tags`, `name`, `read-only`, `note`, `progress`, `meta`, `cell`, `status`, `fault`, `actions`, `tip` |
| **RowList** (also `rowListHtml`) | `label`, `layout` (a preset's name, or `lead`, `key`, `progress`, `figure`, `cells`, `status` in px, and `statusFirst`, `wide`, `progressUnder`) | `--row-padding`, `--row-gap` | none |
| **RowFact** (React only) | `text`, `href`, `tone` (`normal`, `attention`, `warning`, `quiet`), `as`, `of`, `linkProps` | none | `fact` |
| **TaskRow**, **AgendaRow**, **ProjectRow**, **MissionRow** (React only) | those of Row, `now`, `timeZone`, and `owner`, `due`, `priority`; `date`, `owner`; `description`, `open`, `overdue`, `dueToday`, `decisions` (reads "2 waiting"; with its `atLeast`, "2+ waiting"), `lastActivity`; `progress`, `session`, `lastActivity`, `waiting` | those of Row | those of Row |
| **RoadmapRow** (React only) | those of Row, and `progress`, `streams`, `warning`, `lastActivity`, `now`, `timeZone` | those of Row | those of Row |
| **Disclosure** (also `disclosureHtml`) | `label`, `count`, `atLeast` ("2+": something could not be read), `detail`, `mono`, `urgent` (a larger label, and the count as a Count badge: what needs the owner; also needs `count-badge.css`), `level`, `variant` (`box`, `group`, `section`), `open`, `defaultOpen`, `onOpenChange`, `ref` (its header) | `--disclosure-height`, `--disclosure-padding` | `header`, `chevron`, `label`, `detail`, `content` |
| **GroupHeader** (also `groupHeaderHtml`) | those of Disclosure, but `progress`, or `note` with `warns`, for `detail`, and `nested` for `variant` | those of Disclosure | those of Disclosure |
| **RegisterToolbar** (React only) | `label`, `search`, `filters` (at most 4, or 3 beside a `sort`: `id`, `control`, `chips` with `label`), `sort`, `active`, `onClear`, `shown`, `total`, `atLeast` ("24 of 61+": something could not be read), `countUnseen`, `view`, `action`, `more`, `onSelect`, `selection` (`count`, `children`, `onCancel`), `variant` (`flat`, `box`) | `--toolbar-search-width`, `--toolbar-gap` | `tools`, `search`, `filters`, `filter`, `control`, `chips`, `end`, `count`, `selection`, `picked`, `live` |
| **ShowMore** (also `showMoreHtml`) | `state` (`idle`, `loading`, `end`), `count` (of the next page), `onMore` | `--show-more-padding` | `end` |
| **EmptyState** (also `emptyStateHtml`) | `text`, `action` (one Button or Text link; its words in the plain form) | `--empty-padding` | `text`, `action` |
| **Skeleton** (also `skeletonHtml`) | `label`, `rows` (at most 20), `layout` (as for RowList), `note` | `--skeleton-bar` | `bar`, `name`, and those of Row |

- The link of a row holds its title alone and covers the whole row. What stands in a slot lies above it: a link, a checkbox, a switch or a menu is a target of its own
  and never opens the row. Put controls in `lead` and `actions`: there the whole slot is theirs, so a press just beside one does nothing. In `tags` (beside the title), `meta` and `note` only the links, buttons and
  form controls themselves are. `actions` keeps its presses also while a button in it is only words, such as "Saved".
- `selected` is the row whose panel is open. Give focus back to it with a `ref` in `linkProps`.
- The columns belong to the list, so they line up inside it by themselves. A preset's `layout` also gives them the same width from one list to the next. Keep an
  empty entry in `meta` where a record has no value. A longer value makes its column wider; past 240px it wraps.
- In a list narrower than 750px, which is what a 1024px window leaves beside the open menu, each row is a card. That depends on the list, not on the window: beside a
  panel it happens on a wide screen too. Rows of a `wide` layout (project, mission, roadmap) have their metadata under the title up to 960px. A list and a fold take the width of what they stand in, so it must have one.
- A title has two lines at most (`--row-title-lines`); all of it is in the page for a screen reader, and the panel shows it.
- `status` is a word from data (as for `statusOf`) or `{ kind, label }`. Left out, there is none; `null` is "Unknown". The same goes for `recordKey`: `null` is "–".
- A `fault` ("File can't be read") takes the place of progress, metadata and status, which can't be known then, and wraps past 320px. The `actions` stay.
- Whether a record is `readOnly` is the host's decision; the row says it in words. A row without an `href` is no link and does not answer to the pointer.
- Times in a row are text, not the control that shows the exact time: that would be one more tab stop a row. They take `exact="row"`, as the presets do,
  and a progress bar in a row has a tip with its counts: "70 done · 12 running · 3 waiting · 247 to do", or "Progress unavailable". The pointer over the
  text shows its tip, though the link lies over it: a press there still opens the row. The mouse may move onto a tip: it stays while the mouse is
  in its box, and a press there reaches the row under it. A row that Tab or an arrow key brought the focus to shows one tip, the time's, or without
  a time the bar's; focus that a script gives, as a closed panel does, shows none. A tip goes when the focus moves out of its row. Escape hides it
  and goes on, so that a panel around the list closes with the same press. The exact time is also the description of the row's link, not part of its name. A finger and a pen see no
  tip: the panel has the exact time. Load `tooltip.css` with `row.css`. The plain form has no script, so no such tips: its times and bars are as they were.
- Leave out `due` for a finished task: a date that has passed is shown as overdue.
- With `progressUnder` (roadmap) the bar stands under the title and its number under the bar. On a card every progress stands there.
- A roadmap shows one `warning`: the host picks the worst. It has the warning triangle, which is never a status: a late record says "Late" with the circle.
- A count of a project is a link to its list; a zero is text, and one that can't be read is "–".
- A fold is a `<details>`: it works without a script (one opened before the script was ready stays open and tells the host), and a search in the page opens it. Its content stays in the page while it is closed. When it closes with focus
  inside, focus goes to its header. The header is one control, so `detail` holds no link or button.
- Without `defaultOpen` a group is open while work is left in its `progress`. The `count` is what the list shows, the `progress` counts all of the group.
- The toolbar holds no values: the controls in it are the host's, and so are `active`, the counts and the address. Pass `onClear` only while there is something to clear, and
  give the Search field no `results`: the toolbar announces the count.
- Give it `placeholder="Search"`; its `label` says what is searched. Where the field has no room for the word, it shows the icon alone.
- In a place at most 750px wide the filters fold behind "Filters · 2". There a filter shows its `chips` under its `label`; one without them keeps its `control`. The count is not
  on screen there, but still announced.
- `onSelect` adds "Select". While the host passes a `selection`, "2 selected", what it holds and Cancel take the place of the tools, which stay in the page with what was typed in them.
  Focus moves to the bar and back to "Select". The checkboxes go in the `lead` of the rows.
- `state="end"` says "That's everything" and takes the focus of the button. A list with one page needs no Show more.
- An empty state is for a read that worked and found nothing; one that failed is an alert. When its button brings rows back, the host gives focus to the search.
- The second press of a double click on Clear, Select, Cancel or Show more is refused where it would hit what stands there now, for half a second and only at that place.
- Give a skeleton the `layout` of its list: the rows then come in the same columns, and with a preset's name its cards are as high as that preset's usual ones. Rows with a second line need `note`.

`src/examples/rows.tsx` and `src/examples/lists.tsx` have the examples, `src/rows.selftest.ts` and `src/lists.selftest.ts` the self-tests, and `24-ui-rows.spec.mjs` and `25-ui-lists.spec.mjs` in
`apps/control-plane/e2e/specs/` the browser tests.

## Boards

The same contract. A **Board** shows records as cards in columns, one column for each status, and lets a card go to another one.

```tsx
<Board
  label="Tasks by status"
  columns={[{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done', note: 'last 14 days', empty: 'Nothing finished lately' }]}
  cards={tasks.map((t) => ({ id: t.id, column: t.status, recordKey: t.key, title: t.title, href: t.href, foot: <OwnerMark owner={t.owner} /> }))}
  onMove={(id, column) => save(id, column)}
  as={Link}
/>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Board** (`board.css`, `key.css`) | `label`, `columns` (`id`, `label`, `note`, `empty`), `cards` (`id`, `column`, `recordKey`, `title`, `href`, `linkProps`, `selected`, `fixed`, `foot`, `state`), `onMove`, `as`, `headingLevel` | `--board-height`, `--board-column-width` | `columns`, `column`, `head`, `name`, `note`, `count`, `cards`, `card`, `top`, `handle`, `lock`, `title`, `foot`, `state`, `empty`, `ghost`, `spoken` |

- It keeps no places: `onMove` says where a card was dropped, and the card stands there once the host gives back its new `column`. So the host decides what a
  move that fails looks like, and says it in the card's `state` ("Not moved").
- The cards of a column stand in the order in which they are given. After a move the card is scrolled into view, and what had the focus on it keeps it.
- Three ways to move a card. A mouse takes it anywhere, a finger only by its handle, so that a finger on the card scrolls. With the keys, Space or Enter on the handle
  lifts it, ← → Home and End choose a column, Space or Enter drops it, and Escape or leaving the handle puts it back. A screen reader hears each step.
- `fixed` says why a card can't be moved: it then has a lock with these words. Without `onMove` no card has a handle.
- The title is a link that covers the card, so `foot` and `state` hold text and marks, never a control.
- Set `--board-height` where there may be many cards: they then scroll in their column. Below 208px a column (`--board-column-width`) the board scrolls sideways, and in a
  place at most 560px wide it shows one column and a piece of the next. `data-more-before` and `data-more-after` say on which side there are more, for a fade of the host.
- An empty column stays, with its `empty` words: a card can go there.

`src/examples/boards.tsx` has the examples, `src/board.selftest.ts` the self-test and `apps/control-plane/e2e/specs/34-ui-board.spec.mjs` the browser tests.

## Feedback and forms

The same contract. What went wrong stays on the page until it is dealt with; only a success goes away by itself.

```tsx
const { toasts, show, dismiss } = useToasts();
<Toasts toasts={toasts} onDismiss={dismiss} />
```

A form with a Save bar. The host moves `state`: typing makes `clean`, `saved` and `error` to `dirty`; saving makes it `saving`, then `saved`, `conflict` or `error`; `saved` goes
to `clean` after a moment. In a conflict the form shows what was changed elsewhere, and the bar offers "Discard mine" and "Keep mine". Enter on Save in the moment in which the conflict comes, and for half a second after it, doesn't count as "Keep mine". After "Keep mine" the host sets `dirty` again; its next save goes over
the version that was shown, and the bar says so.

```tsx
export function ProjectName({ send }: { send: (name: string, over: string) => Promise<'saved' | 'error' | { stored: string }> }) {
  const [name, setName] = useState('Payments platform');
  const [state, setState] = useState<SaveState>('clean');
  const [theirs, setTheirs] = useState<string | null>(null);
  const edits = useRef(0);
  const stored = useRef(name);
  const changed = () => {
    edits.current += 1;
    // While it saves, a second save would overtake the first; a conflict is settled in the bar.
    setState((now) => (now === 'saving' || now === 'conflict' ? now : 'dirty'));
  };
  const save = async () => {
    const sent = edits.current;
    setState('saving');
    const end = await send(name, stored.current).catch(() => 'error' as const);
    if (typeof end === 'object') {
      setTheirs(end.stored);
      return setState('conflict');
    }
    if (end === 'saved') {
      stored.current = name;
      setTheirs(null);
    }
    // What was typed in the meantime is not saved yet.
    setState(end === 'saved' && edits.current !== sent ? 'dirty' : end);
  };
  // The reader has seen the other name: the next save goes over it. It stays in view until then.
  const keep = () => {
    stored.current = theirs ?? stored.current;
    setState('dirty');
  };
  const discard = () => {
    stored.current = theirs ?? stored.current;
    setName(stored.current);
    setTheirs(null);
    setState('clean');
  };
  useEffect(() => {
    if (state !== 'saved') return;
    const timer = setTimeout(() => setState('clean'), 4000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <>
      {/* Enter in a field submits the form in every state. */}
      <form id="project" onChange={changed} onSubmit={(e) => { e.preventDefault(); if (state === 'dirty' || state === 'error') void save(); }}>
        <FormSection title="Identity">
          <Field label="Project name" help={theirs === null ? undefined : `Saved now: ${theirs}`}><TextField value={name} onChange={(e) => setName(e.target.value)} /></Field>
        </FormSection>
      </form>
      <SaveBar
        state={state} form="project" onDiscard={discard} onKeep={keep} warns={theirs !== null && state !== 'conflict'}
        change={theirs === null ? '1 unsaved change: name' : state === 'conflict' ? `The name is now “${theirs}”` : `Saving replaces the name “${theirs}”`}
      />
    </>
  );
}
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Toasts** (React only) | `toasts` (`id`, `text`, `tone`: `success` or `error`, one `action`), `onDismiss`, `label`; `useToasts()` keeps the list | `--toast-bottom`, `--toast-layer` | `list`, `toast`, `glyph`, `text`, `spoken` |
| **Inline alert** | `tone` (`info`, `warning`, `error`, `partial`), `text`, `sources` (`name`, `reason`), `action`; in React also `onRetry` with `retrying`, `takeFocus`, `focusAfter` | `--alert-padding` | `band`, `main`, `glyph`, `text`, `spoken`, `unknown`, `action`, `sources`, `name`, `reason` |
| **Freshness line** | `updatedAt`, `now`, `timeZone`, `staleAfter` (minutes), `refreshing`, `exact` | `--freshness-gap` | `glyph`, `text` |
| **Form section**, **Form row** (React only) | `title`, `level`, `note` | `--form-section-padding`, `--form-section-gap`, `--form-section-column` | `head`, `title`, `note` |
| **Save bar** (React only) | `state` (`clean`, `dirty`, `saving`, `saved`, `conflict`, `error`, `blocked`), `change`, `warns`, `message`, `savedAt`, `saveLabel`, `onSave` or `form`, `onDiscard`, `onKeep`, `afterSave`, `layout` (`box`, `page`) | `--save-bar-bottom`, `--save-bar-width` | `text`, `status`, `glyph`, `change`, `consequence`, `time`, `actions` |

- One `Toasts` for each page, always mounted: a toast is announced when it is added to a place that was already there. It stands in the lower corner; give it more
  `--toast-bottom` above a tab bar. It lies under an open modal dialog, so a dialog shows its own errors.
- A success goes after 6 seconds, with an action after 10, but never while the pointer or focus is on one. An error stays until it is closed.
- An inline alert stands above the rows of a **partial** read; the host keeps showing them. Name what is missing in `sources`; without them the alert says that it is not known.
- While `retrying`, the alert and its button stay. When the retry fails too, the same words are announced again. When it worked, the host takes the alert away, and the focus goes to the nearest thing around
  it that is still there. Pass `focusAfter`, such as a ref to the list with `tabIndex={-1}`, where another place is better. The page does not scroll in either case. `takeFocus` is for an error in the place of a whole page.
- **Freshness line** takes the time of the last refresh that worked, so leave it as it is when one fails, and say that in an alert. The host moves `now` on. A time that can't be read is
  "Update time unknown", never fresh. While `refreshing`, data that is already old still says so.
- A Form section without a `title` is only the box: for a form whose dialog or page already names it. Fields in a `FormRow` stand side by side while each has 200px.
- **Save bar** holds no values and never touches the fields: after an error or a conflict everything typed is still there, as long as the host leaves it alone. `change` says what will change and stays
  until it is saved; it is cut after three lines, in a conflict after six, and Save is described by it. With `warns` it is a consequence: amber, announced and never cut.
- It stays at the lower edge of what it stands in. In a window lower than 300px it would cover the field in use: there it stands at the end of the form.
- `blocked` is for a form that nobody can save now, such as over a settings file that is damaged: `message` says why, and only Discard is offered.
- Pass `onKeep` and `onDiscard`, or a conflict has no way out. Keep the other text in view until one of the two is saved or discarded.
- Keep the bar mounted while it is `clean`. It is as high as nothing then, but it announces the other states, and it takes the focus of a button that goes away. After Discard, and after "Discard mine", the focus goes to what was thrown away: the field it came from, if that lost its text, else the first field or choice that did. Where that is gone with what was typed, or can only be read, as the name of a picked picture, it goes to a control beside it, such as Browse.
- After a save by key the focus goes to what `afterSave` returns, such as the button that opens a form that has just closed, else to the text field that was last typed in, in the same panel or page. A combobox doesn't count: it can save as soon as it is left. If the save made that field anew, as in a row that was moved, it is the one with the same text. Where there is none, it stays on the bar: after a choice when nothing was typed, with a kept draft that was not typed on, or when the row of the field was removed or its text stood in two fields. It never goes to a button, a link, a checkbox or a switch on its own. After a press of a pointer it stays on the bar, so that no field opens a phone's keyboard.
- Without `onSave` the button submits the form around the bar, or the one named by `form`; Enter in a field then saves too.
- The bar sticks to the lower edge of the box that scrolls. Give that box a `scroll-padding-bottom` of about 64px, and 112px on a phone, where the buttons stand under the words, so that a field
  reached with Tab is not under it.
- Right after its state changes, the bar ignores the pointer for half a second, and so do toasts that move. The second press of a double click on Save, Discard, Retry, Undo or Dismiss
  is refused too where it would hit the page under them, and a key that is held down presses once.
- `useToasts` joins equal toasts without an action: a failure that repeats stands there once and is announced each time.
- For a host's own buttons: `refuseSecondPress(e.nativeEvent)` in a press that takes its button away, `usePressGuard(shown)` for a control that appears under the pointer by itself; `usePressGuard(shown, around)` refuses a key, too, when the focus was in `around` as it appeared. `isKeyPress(e.nativeEvent)` tells whether a click came without a pointer: its `detail` alone does not, because Firefox says 1 for Enter on a link.

`src/examples/feedback.tsx` has the examples, `src/feedback.selftest.ts` the self-test and `apps/control-plane/e2e/specs/26-ui-feedback.spec.mjs` the browser tests.

## Side panel, record header, tabs and section header

The same contract. One record, in the same elements everywhere: a column beside its list from 1241px, a sheet over the page from 761px, a part of the page on a phone.

```tsx
<div ref={list}><RowList label="Tasks">{rows}</RowList></div>
{open ? (
  <SidePanel record={open.id} recordKey={open.id} status={open.status} title={open.title} state={state} onRetry={read}
    fullPage={hrefOf(open)} as={Link} list={list} onClose={backToList} footer={<Button variant="destructive">Delete</Button>}>
    <PanelSection title="Notes" action={<TextLink kind="page" href="#edit" label="Edit" />}>…</PanelSection>
  </SidePanel>
) : null}
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Side panel**, **Panel section** (React only) | `record`, `form` (`auto`, `panel`, `sheet`, `page`), `state` (`ready`, `loading`, `missing`, `error`), `message`, `action` (a button under the words of `missing`), `sources`, `onRetry` with `retrying`, `onClose`, `fullPage`, `takeFocus`, `list`, `footer`, `footerYields`, and all of the header's; a section takes those of Section header | `--panel-width`, `--panel-height`, `--panel-top`, `--panel-bottom`, `--panel-padding`, `--panel-layer` | `reading`, `header`, `body`, `notice`, `footer`, `spoken` |
| **Record header** | `record` (React only), `title`, `hideTitle`, `level`, `recordKey`, `status`, `facts`, `aside`, `details`, `metrics`, `tabs`; in React also `onRename` with `renaming` and `renameError` | `--record-header-block`, `--record-header-inline`, `--record-header-line`, `--record-header-ground` | `frame`, `head`, `line`, `key`, `status`, `facts`, `fact`, `tools`, `title`, `name`, `edit`, `rename`, `field`, `error`, `aside`, `details`, `metrics`, `tabs` |
| **Local tabs**, **Tab list**, **Tab panel** | `tabs` (`id`, `label`, `count`), `value` or `defaultValue`, `onValueChange`, `id`; the list has a `label`, a panel the id of its `tab` | `--tabs-gap`, `--tabs-line` | `tab`, `label`, `count` |
| **Section header** | `title`, `level`, `href`, `count`, `action` | `--section-header-gap` | `title`, `name`, `count`, `action` |

- **Address and history** are the host's. ✕, Escape and a press beside the sheet call `onClose`, which only a panel with `form="page"` may leave out; the host changes its address and takes the panel away.
  So that Back on a phone and in the browser closes the record and stays on the page: add an entry to the history when a record opens from the list, replace it when another record follows (another row, Next in Review), and
  in `onClose` go back to the list's entry, or replace the address where there is none, as after a link from elsewhere. The panel itself never touches the history, in any of its forms. In the dashboard `useDetailParam`
  (`apps/control-plane/lib/use-detail-param.ts`) does all of it:

  ```tsx
  const { value, open, close } = useDetailParam('task'); // ?task=ATLAS-142
  const press = (id: string) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // a new tab: the browser's
    e.preventDefault();
    refuseSecondPress(e.nativeEvent);
    open(id);
  };
  <Row title={task.title} href={`?task=${task.id}`} selected={task.id === value} linkProps={{ onClick: press(task.id) }} />
  {value ? <SidePanel record={value} list={list} onClose={close} title={…}>…</SidePanel> : null}
  ```
- **Data** too. The host says which `state` the record is in and keeps the panel mounted through all of them, so that focus and scroll stay. Pass `title` and `recordKey` as soon as the list knows
  them. The sections and the footer are not drawn before the record has been read: nobody decides on a record that is not there yet.
- **Reading it again** takes nothing away. Set `loading` for the same `record` and keep passing the same `children`: what somebody is typing stays, a thin line at the upper edge and `aria-busy` show the reading,
  and with `error` the notice stands above what is there. Only `missing` takes the record away. Both stay in view, however far down somebody is.
  Set it only for a reading that somebody asked for or should notice, not for every refresh in the background. Whether a decision may still be sent after an `error` is for the host to say.
- **Another `record`** starts at its top, with everything in it drawn anew: what somebody typed or was asked for one record does not stand under the next. A draft that has to come back, also after Back, is for the host to keep, by the id of its record.
  An open question closes with its record and tells the host, also one whose open state you hold, and it stays closed until you have heard it.
  This holds for the questions that are drawn with the record. A section that draws its question later, once it has read something of its own, shows what you say then: close it when `onOpenChange` says so, and don't keep that for later. Safest is to hold the record that was asked about: `open={askedFor === task.id}`.
- **A window that turns** or changes its size keeps the place in the record, also where the panel becomes a sheet or a part of the page.
- **Focus** goes to the title when the panel opens and when `record` changes; give `takeFocus={false}` where nobody asked for the record, such as the first row on a page load. On close it goes back
  to the open row in `list`, to the row that took its place, to what opened the panel, or to the list; without a list to the page's `main`. For an item of a menu that names its button (`aria-controls`) that is the button. Where you open the panel later than the press, put the focus on the button first.
- **Escape** closes the topmost thing. A question, a menu or a dialog inside handles its own; in a text field the first press only leaves the field, and a key that is held down counts once. A host's own overlay calls `preventDefault()`.
- **A double click** opens once: in the press that opens a record, call `refuseSecondPress(event.nativeEvent)`, or its second press can land on what then stands there, or take focus from it.
- **On a phone** the host hides its list (`usePanelForm()` says when), draws Back in its top bar and sets `--panel-bottom` to the height of its tab bar, and `--panel-top` to that of a top bar that stays in view. The footer stands above that bar and above
  the keyboard. The panel has no ✕ there. Where the top bar already shows the title, pass `hideTitle`: the panel keeps its name for assistive technology.
- **Beside a sheet** the page is out of reach. What a control of the record adds to the end of `body` while the sheet is open stays within reach. A menu that is drawn into a container that was in the page before is the host's part: add the container when the menu opens, or draw the menu in the panel.
- No box around the panel may have a `transform`, a `filter` or a `container-type`: it would hold the sheet inside it. While the footer stands at the lower edge of the window, the panel sets
  `--toast-bottom` on the page. Where header and footer would leave too little between them, they scroll with the rest: a footer once it takes half of the panel. With `footerYields` it does so on a phone from 40% of what is seen there above the tab bar: for a tall footer that is needed only after reading. The choices of a short question stay in view.
- A Record header without a panel takes a `record` too: its key is not enough, because the missions of one project share it.
- A title is never cut. With `onRename` it is a button that turns into a field: Enter or leaving the field saves, also when another record comes or Back closes the panel; Escape drops what was typed. A field in which nobody typed sends nothing.
  A title whose save failed, or that was typed while `onRename` was missing, is held: from then on only Enter saves it, the header says so, and leaving the field or the record sends nothing. `onHeld` gets such a title, and `null` once it is saved, set back or dropped: ask before you open another record or close, or it is lost. Bind `onRename` to the record it is passed with: `(title) => save(task.id, title)`. Set `renaming` while it is saved; a `renameError`
  keeps what was typed. Pass both only for the record they are about: a save that fails after another record has come belongs into a toast.
- `status` is a word, a kind with its label, or a control of the host, such as a button that changes it. It stands in the same place and keeps its own look.
- Local tabs are views of one record. Pages with an address of their own are links, in `tabs` of the header. Every Tab panel stays in the page, so nothing typed in one is lost.
- A `count` of `null` could not be read: "–", never 0.

`src/examples/panels.tsx` has the examples, `src/panels.selftest.ts` the self-test and `apps/control-plane/e2e/specs/27-ui-panel.spec.mjs` the browser tests.

## Properties line and Property chip

React only. What a record is, in small boxes. A chip is text until the host passes `onChoose`; then it is a button that opens the list of a Select, on a phone in a `Sheet`, which Back closes.

```tsx
<PropertiesLine label="Properties of ATLAS-142">
  <PropertyChip label="Status" value={task.status} options={statuses} onChoose={save} state={saving} next={wanted} message={problem} onRetry={again} />
  <PropertyChip label="Due" value="24 Dec" />
</PropertiesLine>
<RecordHeader title={mission.title} status={<PropertyChip label="Status" record={mission.id} value={mission.status} options={…} onChoose={save} />} />
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Properties line** | `label`, `children`: chips, and other small controls such as a date picker | | |
| **Property chip** | `label`, `value`, `text`, `kind`, `mono`, `options` (those of a Select, with `status` for its mark and `confirm` for a question), `onChoose`, `state` (`idle`, `saving`, `failed`, `changed`), `next`, `message`, `onRetry`, `record`, `loading`, `open` | `--property-height` | `control` or `fact`, `value`, `saving`, `spoken` |

- The chip saves nothing. `onChoose(value, from)` also says which value was shown, for a host that saves only over that one. Set `state="saving"` and `next` in it: the chip then shows the new word, and
  opens nothing until the host is done. After `failed` it shows `value` again, with the reason and Retry.
- An option with `confirm` is asked about first. The question closes when `value` changes under it, and the chip says "Changed elsewhere"; it closes without a word when `record` changes.
- In a line, the question or the error of a chip stands under all chips. Alone it stands beside it.
- Pass `record` for a chip that stands alone on a page: nothing that was asked about one record is answered for the next. In a Side panel or a Record header their own `record` does that.

## Decision bar and Applied confirmation

React only. The choices for one record, for the `footer` of a Side panel or the end of a page. The bar knows no kind of record and writes nothing.

```tsx
<DecisionBar
  record={item.id} revision={item.revision} revisionLabel="r4" state={state} message={message}
  choices={[
    { id: 'approve', label: 'Approve', effect: 'Delivered to every session', tone: 'primary', needs: ['reviewed'] },
    { id: 'decline', label: 'Decline', effect: 'The change is dropped', confirm: 'Decline this change? It is dropped.' },
  ]}
  checks={[{ id: 'reviewed', label: 'I reviewed this revision' }]} note={{ label: 'Note' }}
  onDecide={send} onCheck={lookUp} after={{ waiting: 3, onNext: openNext, onAnnounced: openNext }}
/>
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Decision bar** | `choices` (`id`, `label`, `effect`, `tone`, `needs`, `needsNote`, `field`, `blocked`, `confirm`), `onDecide`, `state`, `message`, `record`, `revision`, `revisionLabel`, `revisionNote`, `onReview`, `checks`, `note`, `typed`, `onTyped`, `children`, `onCheck`, `after`, `label` | `--decision-gap`, `--decision-note-height` | `line`, `status`, `glyph`, `revision`, `needs`, `choices`, `choice`, `effect` |
| **Applied confirmation** | `text`, `already`, `waiting`, `onNext`, `nextLabel` (in place of "Next · 3 waiting"), `action` (when nothing waits, and always with `already`), `onAnnounced` | `--applied-gap` | `words`, `glyph`, `text`, `clear` |

- `onDecide({ choice, revision, checks, note, text })` is called once per decision. Set `state="busy"` in it, and check `revision` when you save.
  Return the promise of the work (an `async` function does): until it settles, or `state` is `failed` or `open` again, the bar sends nothing more, also when
  `busy` comes late. So it must settle, also when no answer comes: give the request a time limit (`AbortSignal.timeout`), and say `uncertain` then.
- States of the host: `open`, `busy`, `applied`, `already` (nothing was written again), `failed` (everything typed and ticked stays, and "Try “Decline” again"
  sends the same once more, until something is ticked or typed; with `children` there is no such button, as the bar can't see what changed in them) and
  `uncertain` (no answer came: only "Check again", never a second decision). The bar adds two of its own: a question, and a changed revision.
- `state` and `message` belong to one record, and only the host knows which: keep them with its id, `state={sent?.id === item.id ? sent.state : 'open'}`. Otherwise the next record stands there as applied, or shows the error of the one before.
- When `revision` changes, the ticks go and the choices wait until somebody presses Review. A typed text stays. When `record` changes, everything goes.
- To keep a typed text longer, for another record and back, hold it yourself: `typed={{ note, texts }}` (`texts` by the id of the choice, `NOTHING_TYPED` at first) and `onTyped`.
  Keep it by record, and empty it once the decision has gone through: then the bar no longer does.
- Give every choice an `effect`. What it still needs stands under its button, in words; on a phone in place of the effect.
- `blocked` says that nobody can do this here ("Needs core 0.66"), in amber, with a sign. It is not for a step that somebody still has to do, such as
  "Pick the idea to merge into": begin such a picker with the best match and name it in the `effect`, or leave the choice out until something is picked.
- `onAnnounced` comes 2 seconds after the words, and not after a press on Next. Open the next item in it, not in `onDecide`.
  Keep the decided record open until then, also when it has left your list. Otherwise the panel says that the record is missing, and nobody sees the result.
- The way on in `after.action` is a `LinkButton`.
- Applied confirmation alone: keep it mounted with `text={null}`, or the words are not announced. A count that is not known is no "Queue clear".

`src/examples/decisions.tsx` has the examples of these four, `src/decisions.selftest.ts` the self-test and `apps/control-plane/e2e/specs/29-ui-decision.spec.mjs` the browser tests.

## Reading

One function of the host turns Markdown into HTML, and only that one calls `asCleanHtml`. Pages call the function and never `asCleanHtml`, or each of them would vouch for its own HTML.

```tsx
import { asCleanHtml, type CleanHtml } from '@dodd/ui';

export function renderMarkdown(markdown: string): CleanHtml {
  return asCleanHtml(render(markdown)); // your renderer: it writes the author's own HTML as text
}
```

```tsx
import { CodeBlock, CompareFiles, Document, Log, Transcript } from '@dodd/ui';

const fields = Object.entries(frontmatter).map(([name, value]) => ({ name, value }));
<Document html={renderMarkdown(text)} fields={fields} source={{ path: 'content/missions/atlas/README.md', href: '/missions/atlas' }} />
<CodeBlock name="services/payments/retry.ts" code={source} />
<Transcript key={session.id} label={session.title} entries={entries} live={session.live} defaultQuery={q} />
<Log label="Log of maintenance-review" text={log} whole={false} status="Failed" />
<CompareFiles files={[{ path: 'knowledge/limits.md', before: approved, after: proposed, stale: base !== current }]} />
```

| Component | Props | Knobs | Parts |
| --- | --- | --- | --- |
| **Document** | `html` (`CleanHtml`), `headingLevel`, `fields` (`name`, `value`), `source` (`path`, `href`); in React also `ref`, the element of the text | `--document-width` | `fields`, `field`, `text`, `table`, `empty`, `source`, `path` |
| **Picture from another website** (`pictureHtml`) | `address`, `description`, `title`, `place` (`box`, `line`), `named`, `state` (`idle`, `loading`, `failed`) | none | `glyph`, `about`, `name`, `site`, `state` |
| **Code block** | `code`, `name`, `numbers`; in React also `write` and `onResult` of the copy button | `--code-max-height` | `header`, `name`, `code`, `line`, `none` |
| **Log** (React only) | `label`, `text`, `whole`, `note`, `status`, `reason`, `onRetry`; `write` and `onResult` of the copy button | `--log-max-height` | `header`, `status`, `note`, `none`, `words`, `reason`, `retry`, `lines`, `earlier`, `line`, `time`, `text` |
| **Transcript** (React only) | `label`, `entries` (`message`, `tools`, `event`, `gap`), `live`, `gone`, `reason`, `onRetry`, `query`, `defaultQuery`, `onQueryChange`, `link`, `write` | `--transcript-max-height`, `--transcript-top` | `header`, `hits`, `count`, `query`, `none`, `title`, `reason`, `retry`, `messages`, `entry`, `who`, `name`, `time`, `text`, `missing`, `fold`, `words`, `failed`, `refused`, `calls`, `tool`, `input`, `state`, `result`, `more`, `link`, `fact`, `glyph`, `live` |
| **Compare files** (React only) | `files` (`path`, `before`, `after`, `from`, `firstLine`, `stale`, `cut`, `fault`), `reason`, `onRetry`, `file`, `defaultFile`, `onFileChange`, `layout`, `defaultLayout`, `onLayoutChange`, `sides` | `--compare-max-height` | `header`, `total`, `files`, `file`, `name`, `counts`, `count`, `change`, `warning`, `pane`, `path`, `alerts`, `note`, `none`, `sides`, `lines`, `block`, `pair`, `line`, `number`, `sign`, `text`, `fold`, `words`, `reason`, `retry` |

- **Document takes HTML that the host has already cleaned.** It never turns Markdown or HTML into markup by itself, and it can't tell whether HTML is safe: `asCleanHtml` is the host's word for it and checks
  nothing. Clean means: made by a renderer that writes the author's own HTML as text, without scripts, handlers, `style`, SVG, frames or `<base>`.
- **What the cleaner must take out, because the document does not hold it:** `image` and `feImage` in SVG, `url()` and `@import` in CSS, `<link>`, `<base>`, `<meta http-equiv="refresh">`, `<object>`, and
  frames with `srcdoc` or a `data:` address. Each of them can ask another website, or run something, without a press. What is held, on every element: `src`, `srcset`, `poster` and `background`.
- If SVG other than that of `pictureHtml`, MathML, a form list, a text box, `<style>` or another element whose content is not plain markup was left in, every address after it is held until
  the browser puts back its own, and code and tables after it get no stop for the Tab key.
- **Pictures from other websites are not asked for until their button is pressed** (D48), because asking tells the website who reads what, and when. A renderer writes `pictureHtml` for such a picture
  (`outsideAddress` finds them). A plain `<img>` that was left in the HTML is held back too: its address is renamed before a browser sees it, then it becomes the same button. A second address
  (`srcset`, `poster`) on another website is dropped for good. Pictures of the page's own host, which only the browser knows, are put back.
- A picture says that it loads, for at most 30 seconds. One that fails says so and can be tried again. The website does not learn the address of the page (`no-referrer`).
- The plain form needs `watchDocument(element)` once it is in the page. Without a script the pictures stay unloaded, and the fold with the details still works.
- Code and tables scroll inside themselves; they are a stop for the Tab key only while there is something to scroll.
- Each paragraph, heading and cell starts on the side of its own language. The bullets of a list stand on the side of its first text, unless the renderer gives the list a `dir`.
- `fields` take the values as YAML gives them: a list, yes or no and a date are shown in words, and only a missing one is "–". `html` is `null` when the document could not be read; it says so, as blank
  HTML says that the document is empty.
- A page that has a title of its own passes `headingLevel={2}`: the document's first heading then counts as the second level for a screen reader, the next ones follow, and all keep their look. Without it a
  page would have two titles. The number is what an `h1` counts as: with 2 an `h1` counts as 2, an `h2` as 3, and so on to 6. After the first SVG, MathML or other content that isn't plain markup, headings keep the level of their tag, and code, tables and lists get no name and no direction.
- The document has no border, no title of its own and no controls: marking it read is the page's.
- **Code block** shows and copies the code as it is; its line numbers are drawn, so they are never selected with it. They stand there when there is more than one line, unless `numbers` says otherwise.
  Empty code and code that could not be read (`null`) say so, and have no copy button.

- **Compare files** works out the differences itself, from the text before and the text after. `null` before is a new file, `null` after a removed one, and anything else that is no text is a file that
  could not be read. For a part of a file pass that part and its `firstLine`.
- `files` is `undefined` only while the files are fetched for the first time; `null`, or a `reason` without files, says that they could not be read. The same holds for the `text` of a Log. **While a host
  fetches again it keeps passing what it had**, or the reader loses the place and what was opened.
- The header counts the files that are out of date, because on a phone the list shows only a few. A file says when it is out of date (`stale`: it has changed since), cut off (`cut`), renamed, the same, empty or not comparable (`fault`, such as a picture). It stays the host's to stop an approval then.
- Lines wrap: one who approves a change sees all of it without scrolling sideways. Characters that can't be seen show as their code, and so do unusual spaces on a changed line. A change of line ends alone is said in words. The sign and the number are not selected with the text.
- Long stretches without a change are folded behind a button. Files of 5000 lines are drawn at once; what is beyond 6000 lines waits behind a button. More than 3000 changed lines are not matched
  one by one, and the component says so. `diffLines` gives the same lines and counts to a host.
- With `--compare-max-height` the lines scroll inside. Five of them always have room: with long warnings the whole pane scrolls.
- Below 640px the list stands above the lines, and the layout is always unified.
- **Log** offers "Copy whole log" only when the host says that `text` is the whole log (`whole`). Otherwise it says that this is only the end, and has nothing to copy: an end alone would pass for all of it.
  `note` replaces that sentence: say there where the whole log is.
  While `text` is `undefined` it is being fetched; `null` is a log that is gone or could not be read, with the host's `reason` and a way to try again.
- With `--log-max-height` a log opens at its end and stays there while it grows, until the reader scrolls away. Then the line at the top stays where it is, also when the host cuts off the first lines.
  The `label` names the run, so it must stay the same while the run goes on: another `label` is another run, which starts at its end again. It draws its last 2000 lines first; earlier ones wait behind a button.
- A time at the beginning of a line is grey, and a line that begins like an error ("ERROR", "Error:", "TypeError:") is coral. Colours of a terminal are taken out of what is shown, not out of what is copied.
- **Transcript** shows every text of a session as text: nothing of it becomes markup or a link. Of Markdown it reads only fences, which become a Code block, and `words of code`.
- **Give every entry an `id` when the session is live or the host leaves entries out.** An open fold, the place of the reader and the hit they are at stay with the `id`. Without one the number of the entry counts, and they move to
  another entry as soon as one before it comes or goes. An entry that says the same as before is not worked out again; one that changed must be a new object. The fields, beside `id` and `kind`:

  | `kind` | Fields |
  | --- | --- |
  | `message` | `from` (`me`, `agent`), `text` (`null`: it could not be read), `name` in place of "Me" and "Agent", `time`, `cut` |
  | `tools` | `calls` (`name`, `input`, `state` (`done`, `failed`, `refused`), `result`), `label` in place of the words on the fold, `omitted` (how many more calls there were) |
  | `event` | `text`, `time`, `href`, `status` (a kind of Status, such as `running` or `done`) |
  | `gap` | `count`: how many messages the host left out |
- Its search starts with `defaultQuery` or `query`, such as the words of the search that led here, and counts every hit in the messages, their code, the events and the tool calls: also in folded ones, which open when the reader gets there. Names of senders and of code boxes, times and states are not searched. Next and
  previous, or Enter and Shift+Enter in the field, go round. The search bar stays in sight; set `--transcript-top` to the height of what the page keeps at its top. It needs two characters, and marks the first 1000 hits.
- Tool calls are folded under what ran; how many failed or were refused stands on the fold. `gap` says how many messages the host left out, `cut` that a message is only a beginning.
- `entries` is `undefined` while they are read, and `null` when they can't be shown: with `gone` the session is not there any more, otherwise `onRetry` offers to try again. A `reason` beside entries stands above them. While `live`, the end stays in sight
  until the reader scrolls away, opens something there or searches. That needs `--transcript-max-height`: without it the page scrolls, and stays where it is. Give each session a `key` of its own, so that another one starts fresh. Load its CSS after that of the search field.
- `CopyButton` has `words`: `true` shows its label beside the icon ("Copy path"), a text shows a short form of it, as the "Copy" of a Code block. Use it wherever there is room, because a phone has no
  tooltip.

`src/examples/reading.tsx` has the examples, `src/reading.selftest.ts` the self-test and `apps/control-plane/e2e/specs/28-ui-reading.spec.mjs` the browser tests.
Compare files and Log have `src/examples/compare.tsx`, `src/compare.selftest.ts` and `29-ui-compare.spec.mjs`;
the Transcript has `src/examples/transcript.tsx`, `src/transcript.selftest.ts` and `30-ui-transcript.spec.mjs`.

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
| `hover` | A row or an unfilled control under the pointer: subtler than `selected`. A control filled with `raised` uses `selected` on hover. |
| `outline` | A control's edge and state indicators: at least 3:1 on every ground. `separator` stays decorative. |
| `tint-emerald`, `-amber`, `-coral`, `-blue`, `-violet` | The fill behind a notice, row or block of that meaning. The row whose panel is open has `tint-emerald` over all of it, and no line at its edge. |

The self-test computes contrast for every text colour on `canvas`, `sidebar`, `surface`, `raised`,
`hover` and `selected`, and on every tint, and fails under 4.5:1. Every colour a glyph, mark, line or bar is drawn in must reach 3:1 there. The exceptions are the empty part of a
progress bar and the dash between two steps, both in `separator`: the number, or the order of the list, says the same in text.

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
