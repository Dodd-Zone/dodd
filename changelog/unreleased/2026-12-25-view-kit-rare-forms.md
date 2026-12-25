---
type: Fixed
summary: "Reports and apps of a project: a progress without a value says \"Not known\" instead of 0, and a header follows a status that a script sets later."
---

## What changed

In the View Kit (`packages/view-kit`), for reports and apps under a project:

- `dodd-progress` without a `value`, or with one that is no number, says "Not known". Before, it said "0 of 100".
- `dodd-header` follows `title`, `eyebrow`, `status` and `status-label` that a script sets later, as `dodd-widget` does.
- A plain `<table role="presentation">` has no lines, and one with `border="1"` has upright ones too.
- A `pre` or a table whose text only runs over, and can't be scrolled, is no stop of the Tab key any more.
- In a narrow card of `dodd-stats` the number is smaller at every width of the window, so a long one breaks later. A short sort button is 44px wide under a finger.
- An app's own button has a readable ground also under a text that is exactly half as light as white.
