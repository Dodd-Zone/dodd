---
type: Fixed
summary: "Tasks keeps a typed search when you switch view and the List's Finished choice across a reload, says only true things when empty, and shows a worktree's branch once."
---

## What changed
- A search typed in Tasks and not yet confirmed with Enter goes with the next view switch instead of being dropped. The List's Finished or All choice is `?show=done|all` in the address, so a reload or a shared link keeps the list a chosen task came from.
- The empty Tasks page on a phone points to Add & filter instead of "above", where there is no field. An empty Today says nothing is open once instead of twice.
- The task panel shows a linked worktree's branch once: the package's chip that names the branch is the Branch row, with its state.
