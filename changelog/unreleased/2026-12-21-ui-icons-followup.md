---
type: Changed
summary: "Shared UI icons follow the design map — The @dodd/ui icon subset drops the bare arrow icons, and the package's generators refuse unsafe icon names and token values. Nothing in an install changes: no host uses the package yet."
---

## What changed
- Icons: `arrows-maximize` (replaces `maximize`), `external-link` (replaces `arrow-up-right`), `chevron-left` (replaces `arrow-left`, also Back), `trending-up`, `trending-down`, `sort-ascending` and `sort-descending` are in the D36 set. `arrow-up`, `arrow-down`, `arrow-up-right`, `arrow-left` and `maximize` are removed, and the self-test fails if one returns (owner decision, 2026-12-21). `arrow-bar-to-down` (Inbound) stays.
- `scripts/vendor-icons.mjs` refuses an icon name that is not lower-case words joined by dashes (a `__proto__` entry would have set the object's prototype), names the file when a JSON input is malformed and the package when `@tabler/icons` is not installed.
- `scripts/build-tokens.mjs` refuses a value holding `;`, `{`, `}` or `url(` (an `{alias}` aside), a key outside `a-z`, `0-9`, `.` and `-` in words, and two tokens that end up with one CSS name (a dotted key beside nested keys, or a dot against a dash). A malformed `tokens.json` is reported with its file name.
- `.gitattributes`: `packages/ui/**` is `text=auto eol=lf`, so a binary file added later (a font, an image) is not rewritten.
- Self-tests cover every new rejection path.

## Upgrade steps
None.
