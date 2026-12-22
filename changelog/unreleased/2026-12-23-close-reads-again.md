---
type: Fixed
summary: "A page no longer keeps its old content after a refresh — a task set to Doing and closed shows as Doing on its mission at once."
---

## What changed

The answer to a refresh comes in parts. When one part arrived at the very moment the page began to wait for it, the React inside Next 15.5 forgot to go on, and the page showed its old content until something else on it changed. This could happen after every save, close or refresh in the dashboard, most likely on a busy computer. The fix is React's own (`facebook/react#36134`), applied to `next@15.5.31` as a pnpm patch in `patches/`. A new self-test runs Next's own router and React through each order in which the parts can arrive.
