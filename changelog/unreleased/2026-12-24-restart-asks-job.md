---
type: Changed
summary: "Restart and Update now ask first when a job is still running, and name it."
---

## What changed
- **Restart** on System > Versions and updates stopped a running job without a word. Now it asks: "Restart Dodd now? nightly-backup is still running. Restarting stops it." with "Restart now" and "Cancel". When no job runs, the question is the one from before.
- **Update now** asks the same before it starts, because an update stops the dashboard too. An update prepares itself for some minutes first, and a job that starts in that time is stopped without a question.
- The server checks it, not only the page: it starts nothing without a yes for the job that runs. If another job has started by the time of the yes, it asks again.
- On Linux and macOS a job that was started with **Run now** could go on alone after the dashboard had stopped, while its run stood as interrupted. Now it stops with the dashboard.
- If Dodd can't read whether a job is running, it says so and asks. A job that was started in a terminal goes on through a restart, so Dodd does not ask about it.
