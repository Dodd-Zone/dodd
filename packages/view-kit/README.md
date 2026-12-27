# @dodd/view-kit

The script and stylesheet the dashboard inlines into a sandboxed project document (a report or a
trusted app). Plain files, no build step. The contract is in
[project-hub.md](../../docs/project-hub.md), "How reports and apps are kept apart"; this package is
the kit half.

- **Channel (D28).** `ready` is the only window message and carries the nonce from the document's
  `#n=` fragment. The host answers with a `port` message transferring a `MessagePort`; the kit sends
  `hello` with the nonce on it, then everything else (and every reply) uses the port. Messages
  posted before the port arrives wait in a queue.
- `kit.js` builds the elements below once the document has parsed, turns `[[target|label]]` and
  `data-dodd-link` into `navigate` messages, and posts `ready` and `resize` to its parent: how
  tall the document is, or `fills: true` for a document that uses its window. **A report with no window
  units (`vh`, `vmin`, `cqh`), no height in percent on `html` or `body` and nothing placed against the window
  (`position: fixed`) is as tall as its content. A report that uses them for more than small gaps, and every
  app, has the height of the browser's window and scrolls inside.** So does a report that is taller than 100000 pixels (a pack's page: 20000), or whose
  height still changes 2 seconds after the reader or its content did something. This rule is `height.js`,
  which `kitAssets()` puts into the script; the page of a pack, whose document may run nothing, uses it from outside (`@dodd/view-kit/height`). In an app document (`<html data-dodd-mode="app">`) it also exposes `dodd.action(name, input)`; the
  host answers with `{ dodd: "view/1", type: "reply", id, ok, result | error, code }`, accepted
  only when `event.source` is the parent window. It never evaluates a string and builds no markup
  from data.
- Links: a click on any `a[href]`, `area[href]` or `data-dodd-link` is cancelled in the capture phase, so
  the frame never navigates itself. `#place` scrolls to that place in the document and opens a fold around it; an
  app that cancels the press keeps such a link for itself. The host opens a link, not the browser: the middle button does nothing in the frame,
  and a press with Ctrl, Shift, Alt or Cmd opens a link that the kit sees as a plain one does, and nothing else: it ticks no box, opens no fold
  and follows no `#…` link in an app. A
  target that is a dashboard path or an `http(s):` URL with no whitespace, control character or backslash becomes
  a `navigate` message; anything else becomes one with an empty `href`, so that the host can say that the link leads nowhere.
  `dodd.action` rejects at once with `too-large` (the 64 KiB limit is in UTF-8 bytes), `unsendable` (the
  input has no JSON form) or `no-host`; a refusal from the host carries its own `code`.
- **The look is that of `@dodd/ui`.** `kit.css` carries a copy of its tokens (`--dodd-*`) in a
  `:where(:root)` block, and `src/kit.selftest.mjs` fails when one of them is not the value in
  `packages/ui/src/tokens`, or when a sign in `kit.js` is not its drawing. The names a report or the
  workspace stylesheet may set (`--surface-*`, `--fg*`, `--accent`, `--project-accent`, the status
  colours, `--font-*`, `--space-*`, `--text-*`, `--radius`) point at those tokens. The block only
  fills in what a document does not define. Dark only.
- **A report's own plain markup** gets the same heading type and the lines of the kit's tables and code
  blocks, without a fill or a text colour of the kit's, and a `<table>` wider than its place scrolls in
  its own box. These rules give way to any style of the report; a table with `border="0"`, or with `role="presentation"` for the layout, keeps no lines, and one with another
  `border` has upright ones too. The frame loads no font file, so headings take the font of the text.
- **An app's own buttons** (`button` and the button kinds of `input`) look like those of the dashboard, 32px high and 44px on a phone or
  under a finger. Any style of the app wins, also its own size; under a finger a button without a `padding` of its own is at least 23px
  high, and higher with a smaller font: 29px at 10px, all 44px at `font-size: 0`. The ground follows the text: dark under a light text, light under a dark one, also in an app that is light without saying so.
- A state is a sign and a word, never a colour or a bar alone: a step, a status and a callout have
  their own drawing, and a callout says its tone to a screen reader.
- `kitAssets()` returns `{ js, css, jsHash }`; `jsHash` is `sha256-<base64>`, to be quoted in
  `script-src`.

In a report it also remembers which `<details>` the reader opened or closed and tells the page, which gives that to the frame that
takes this one's place (`docs/project-hub.md`, `folds`).

| Element | Attributes |
| --- | --- |
| `dodd-header` | `title`, `eyebrow`, `status`, `status-label`; text is the lede. A script may change them, or the text, later; an element it puts in becomes its text |
| `dodd-stats` | children with `data-label`, `data-value`, `data-tone`, `data-note` |
| `dodd-progress` | `value`, `max`, `label`, `tone` |
| `dodd-table` | wraps a `<table>`; `sortable`, `filter="<label>"` |
| `dodd-tabs` | children with `data-tab="<label>"`; `selected` |
| `dodd-steps` | children with `data-state="done\|current\|todo"` |
| `dodd-callout` | `tone`, `title` |
| `dodd-cols` | `count="1\|2\|3"` |
| `dodd-widget` | `label`, `value`, `unit`, `status`, `status-label`, `updated`, `state="ok\|loading\|invalid\|revoked"` |

Without a `value` a `dodd-progress` says "Not known". Tones are `ok`, `warn`, `danger`, `info`, `muted`; each is shown as a drawing with its word (a callout's word is for screen readers).
Without a `status-label` a status says "OK", "Needs attention", "Problem", "For information" or "Nothing to note". The host
page supplies `<main>` (axe's only finding on a kit-only document is the missing landmark).
Test: `pnpm --filter @dodd/view-kit selftest`.
