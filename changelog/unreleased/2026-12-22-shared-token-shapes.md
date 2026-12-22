---
type: Security
summary: "Secret masks and the leak scan know GitHub's current app token format — one shared, linear-time scan for GitHub tokens and JWTs replaces the separate patterns."
---

## What changed
The places that hide or report secrets each had their own patterns for GitHub tokens and JWTs. They now share one scan, `packages/core-lib/src/token-shapes.mjs`:

- **Where:** outcome text, session checkpoints, facts and logs, the leak scan with the git guard and content commits that use it, service logs, the council reporter's recorded errors, and the values the project conversion withholds.
- **Current app tokens:** a GitHub app token in the current format is masked or reported whole, also inside quotes or a URL, before a full stop, and when the text was cut in the middle of it.
- **After an escape:** GitHub tokens and JWTs are also found right after a terminal colour code, a written-out `\n`, `\r`, `\t` or `\u0022`, and a percent-encoded character such as `%3D`.
- **Same results otherwise:** whatever was masked or reported before still is.
- **Cost:** the scan reads each stretch of text a fixed number of times, so its cost is linear in the length of the text.
- **Council reporter:** a JSON parse error stays readable in the recorded reason (`Unexpected token '<', ...`), while a value after the word "token" is still masked.

The rules in `ops/scripts/lib/leak-rules.mjs` keep a `re` for packs that build their own scan from it. The two token rules also have a `find`, which `scanText` uses.
