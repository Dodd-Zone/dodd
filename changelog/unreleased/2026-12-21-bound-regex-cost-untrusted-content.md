---
type: Security
summary: "Crafted links, notes and comments slow Dodd down less — Bound regex cost on untrusted content in Markdown and wiki link extraction, task comment and inbox note trimming, and the improvement-bullet backfill reader."
---

## What changed
Text written into `content/` by any caller is parsed by regexes that could backtrack on long runs of repeated openers or blanks. These spots now cost time linear in the text:

- **Markdown links** (`content-links.mjs`, used by the content index and content moves): each inline link target is scanned once. The matches are the same as before.
- **Wiki links** (`[[target]]`, `[[target|label]]`, `[[target#heading]]`) in the content index: found by one pass over the text. The matches are the same as before.
- **Task comments:** adding a comment trims the end of the existing comment file with `trimEnd()`. The stored text and the separator between comments are unchanged.
- **Inbox notes:** reading and editing a note trims its end with `trimEnd()`. The result is the same.
- **Improvement bullets** read by `proposals --backfill`: a bullet marker must now be followed by a space or tab. A marker followed by another kind of blank (a no-break space or an ideographic space, say) is no longer read as a bullet.

This does not make every parser in Dodd linear; only the spots above are covered. New self-tests compare each one with the former behaviour and check that its cost stays flat on large hostile input.
