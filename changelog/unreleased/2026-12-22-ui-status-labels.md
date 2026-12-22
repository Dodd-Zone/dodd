---
type: Added
summary: "The @dodd/ui package gains its status and label components: status tones, Count badge, Key, Tag, Owner mark, Working now, Risk mark and Time. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `Status` also takes the tones healthy, attention, off, protected and unknown. `statusOf` turns a label from data into a status: the design's words, a map for one place, neutral for any other word, "Unknown" for a missing one, and never an error.
- `Count badge` (exact, partial, unavailable; zero draws nothing), `Key`, `Tag`, `Owner mark`, `Working now` and `Risk mark`. Key and Tag also as plain HTML with the same markup.
- `Time`, as React and as plain HTML: relative, ago, due, agenda, date, clock and waited wording, counted in the time zone the host passes. A plain date is the same day in every zone. The exact time shows on hover, keyboard focus and tap.
- `useTooltip` can toggle its tip with a press, and hides it when something outside is pressed.
- The end-to-end suite has `21-ui-status.spec.mjs`, on a helper for the examples page (`e2e/lib/examples.mjs`).

## Upgrade steps
None.
