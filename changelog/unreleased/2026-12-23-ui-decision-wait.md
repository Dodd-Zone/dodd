---
type: Fixed
summary: "Decision bar: after a failure the choices open again, also when the request before never ended"
---

## What changed
- `DecisionBar` of `@dodd/ui` sends nothing more until the host has answered. A `state` of `failed` or `open` now counts as that answer, also when the promise of the request is still on its way.
- Each decision has a lock of its own, so the late end of an older request does not open the bar while a newer decision is on its way.
- No page uses the component yet.
