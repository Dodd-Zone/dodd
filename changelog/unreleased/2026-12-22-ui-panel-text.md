---
type: Changed
summary: "In the side panel of the @dodd/ui package, what somebody typed is no longer lost while a record is read again. Nothing in an install changes: no host uses the package yet."
---

## What changed
- `SidePanel`: a record that is already there stays while it is read again, and when that fails. A thin line at the upper edge shows the reading; the skeleton is only for a record that is not there yet.
- A title that is half typed is saved for its own record when Back or another record closes the field, as a press on another row already did.
- Text typed in the footer, and a question that is open anywhere in the panel, go with their record and never stand under the next one.
- After a sheet that was opened from a menu closes, focus goes back to the button of that menu. Of two open sheets, Escape closes the upper one.

## Upgrade steps
None.
