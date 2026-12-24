---
type: Changed
summary: "For people who work on Dodd: a change to a file that builds HTML from data now needs a full review."
---

## What changed
Files of `@dodd/ui` that build HTML from data need a full review when they change. `.github/path-map.json` has a rule for them. The self-test of the review tool
looks at what is in the files, so most new ones under another name fail there until the rule names them. A component
that only calls `isSafeHref` is not one of them.
