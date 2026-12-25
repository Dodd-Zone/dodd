---
type: Added
summary: "A project's own page can be renewed by itself every 5 to 10080 minutes, while Dodd runs."
---

## What changed
- In the project's Settings, **Own pages** has a third choice for each page that names its script: **Every … minutes**. **Refresh** on the page works beside it.
- Dodd's scheduler does it, so it happens only while Dodd runs and not while the jobs are paused. A page whose time passed meanwhile is renewed once at the next start.
- A script that waits for your approval isn't started, and a run that fails leaves the page as it was; the next try is after the same number of minutes.
