---
type: Fixed
summary: "Restore Claude hooks after plugin installation — Cached commands load from the registered local core, and delegated T3 sessions skip the duplicate log reminder."
---

## What changed
Claude Code plugin 0.16.1 restores lesson delivery, guards, checkpoints, model advice and verification from a directory marketplace install. The owner session keeps its reminder. Delegated sessions retain self-checks and verification.

## Upgrade steps
- **After:** With the local marketplace pointing to the upgraded core, run `claude plugin update dodd@dodd` at the installed scope in each Claude profile and restart Claude Code.
- **Verify:** Check `/plugin` for the updated version and start a fresh session in a workspace with an approved always-on lesson. Its summary should appear at startup.
