---
type: Changed
summary: "Links in a project's report or app and in a pack's page follow one rule, in one place."
---

## What changed
- The rule for where such a link may lead is in one file now, `apps/control-plane/lib/frame-links.ts`, with a self-test of its own. Links that the documentation describes work as before.
- A link in a report or an app is opened by the dashboard, not by the frame.

## Upgrade steps
None.
