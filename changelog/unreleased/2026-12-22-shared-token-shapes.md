---
type: Security
summary: "Secret masks and the leak scan know GitHub's current app token format — one shared, linear-time scan for GitHub tokens and JWTs replaces the separate patterns."
---

## What changed
The places that hide or report secrets each had their own patterns for GitHub tokens and JWTs. They now share one scan, `packages/core-lib/src/token-shapes.mjs`:

- **Where:** outcome text, session checkpoints, facts and logs, the dashboard's session search and tool calls, the leak scan with the git guard and content commits that use it, service logs, the council reporter's recorded errors, and the values the project conversion withholds.
- **Current app tokens:** a GitHub app token in the current format is masked or reported whole, also inside quotes or a URL, before a full stop, and when the text was cut in the middle of it. A scan reports one from ten characters after `eyJ`, so a mention of the format does not stop a commit. Names such as `highs_52_week.min.js` are left alone.
- **After an escape:** GitHub tokens and JWTs are also found right after a terminal colour code (24-bit colours included), a written-out `\n`, `\r`, `\t` or `\u0022`, and a percent-encoded character such as `%3D`.
- **Joined values:** a credential-named value that holds a token and more text is masked whole, for a token of any kind.
- **What differs otherwise:** every JWT and GitHub token that was masked or reported before still is. In outcome text and the dashboard, a word joined to an app token by `/`, `=`, `+`, `_` or `-`, with no credential name before it, now stays readable, as it already did beside other tokens.
- **Long log lines:** of a service's line over 4,000 characters the log keeps the end, now from the first space on and marked with `…`, so that no half of a word is left.
- **Cost:** the scan reads each stretch of text a fixed number of times, so its cost is linear in the length of the text.
- **Council reporter:** a JSON parse error stays readable in the recorded reason (`Unexpected token '<', ...`), while a value after the word "token" is still masked.

The rules in `ops/scripts/lib/leak-rules.mjs` keep a `re` for packs that build their own scan from it. The two token rules also have a `find`, which `scanText` uses.
