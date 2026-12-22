---
type: Fixed
summary: "An update or a restart from the dashboard keeps a background start in the background."
---

## What changed
- **Update now**, a restart from the dashboard and `dodd update` used to bring a dashboard started with `dodd start --background` back in a minimised window on Windows, and closing that window stopped Dodd. It now comes back as a background start, with its log in `dodd logs`, on every system and with every launch strategy. A dashboard that ran in a window still comes back in one.
