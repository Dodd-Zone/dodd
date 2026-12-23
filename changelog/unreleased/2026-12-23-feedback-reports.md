---
type: Added
summary: "Feedback reports can be kept in the workspace, also by agents (MCP tool feedback_report); nothing is sent."
---

## What changed
- New routes under `/api/feedback` and a store in `.dodd/feedback/`, one folder for each report
  (docs/dashboard.md, "System"). The dialog and the list come with the redesign.
- New MCP tool `feedback_report`: an agent's report waits until the user keeps or rejects it.
