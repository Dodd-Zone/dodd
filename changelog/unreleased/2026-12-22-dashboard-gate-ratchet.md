---
type: Changed
summary: "Dashboard gates can only tighten, and new coloured left edges are refused."
---

## What changed
- The dashboard self-test compares the gates with the merge base: each rule's counted violations, the known-bugs list and the gate rules may only shrink, so moved code passes; without a base it fails.
- A counter refuses coloured left edges. One case is allowed: the 2px accent bar on the selected row. Today's edges are counted in a suppression file. Nothing visible changes.
