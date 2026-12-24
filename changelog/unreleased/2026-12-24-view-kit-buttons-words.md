---
type: Changed
summary: "Buttons of a project's app look like those of the dashboard, and a status in a report says a word."
---

## What changed

A project's app gets the dashboard's look for its own buttons, 32px high and 44px on a phone. Any style of the app still wins, also its own
size, and the ground follows the colour of the text, so an app with light colours keeps readable buttons. A widget or header with a
`status` and no word of its own says "OK", "Needs attention", "Problem", "For information" or "Nothing to note", no longer "warn" or
"muted". A widget also takes `status-label`, as the header does.

Reports and apps need no change.
