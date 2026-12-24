---
type: Fixed
summary: "A project's own values say Warning or Problem again, and one that isn't there yet no longer looks broken."
---

## What changed
- **A project's Overview:** the `status` of a value stands at it in words, "OK", "Warning" or "Problem", as in 0.65.0. A value whose file or feed has given nothing yet says "No value yet"; "Value unavailable" is only for one that can't be used, now also after a feed's failed refresh when the page is opened again: its reason is kept in place of the older value.
- **Health:** the old address `/library/health#health-knowledge` leads to the first check about lessons, known issues, session logs, saved knowledge and what each session loads that found something. These checks stand in several groups now.
- **Notices of a pack** (`contributes.attention`, such as GitHub's pull requests that wait for your review) stand on no page of the new dashboard, only in the brief that a session reads at its start. The pull requests themselves are in Inbound.
- **Chips of a pack at a task** (such as the state of its pull request) stand in the open task, as text. The rows of Tasks and of roadmaps no longer show them.
