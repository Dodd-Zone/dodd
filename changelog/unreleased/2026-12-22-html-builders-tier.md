---
type: Changed
summary: "The review tier counts the files of `@dodd/ui` that build HTML from data as critical (T1)."
---

## What changed
`.github/path-map.json` has a rule for them. The self-test of the review tier looks at what is in the files, so most new
ones under another name fail there until the rule names them. A component that only calls `isSafeHref` stays T2.
