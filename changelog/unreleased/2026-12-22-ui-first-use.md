---
type: Changed
summary: "The dashboard now uses the @dodd/ui tokens and its first two components, Skip and the Missions count on Today."
---

## What changed
- The dashboard's color, spacing and size names point at the `@dodd/ui` tokens where both mean the same value. The menu, panels, selected rows and main text change by a shade that is hard to see; lines, hover and secondary text keep their color for now.
- On Today, the Missions count in Workspace opens the Missions page. A count that can't be read says "unavailable".
- `Tooltip` in `@dodd/ui`: an icon button that only stays open, such as "Collapse sidebar", keeps its tooltip. A button gives it up only while its popup is open.

## Upgrade steps
None.
