---
type: Fixed
summary: "After a task is set to Done under Open, j and k go on from where it stood"
---

## What changed
- When the open record leaves the list by itself, such as a task set to Done under "Open", `j` and `k` go to the row after or before the place where it stood. Before, `j` began at the top and `k` did nothing, or `j` passed over a row when the focus was on the one that left.
- After a search or a filter that takes the open record out of the list, `j` begins at the first row that is found, as before.
