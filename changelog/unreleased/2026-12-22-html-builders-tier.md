---
type: Changed
summary: "The review tier counts the files of `@dodd/ui` that build HTML from data as critical (T1)."
---

## What changed
`.github/path-map.json` has a rule for them. The self-test of the review tier looks at what is in the files, so a new
one under another name fails there until the rule names it.
