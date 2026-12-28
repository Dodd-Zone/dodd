---
type: Fixed
summary: "Saves of a project app: none is lost when two run at once on machines that look the same or whose clocks differ, and a lock left by a crash no longer blocks for good."
---

## What changed

- A project app's save (`project.data.save`) that was paused for more than a minute, for example by a computer that slept, no longer
  overwrites a later save. It is refused as `stale`, and it doesn't give back the lock of the other.
- Two Linux machines or containers with the same name that share a workspace no longer take each other's lock while it is in use.
- The age of a lock is measured by the clock of the shared folder, so a computer whose clock is wrong doesn't take a new lock.
- A lock left by a crash is taken over after a minute, or after two when the clock was set back since. Before, it could stay for good when a container started again,
  when another program got the same process number, or when the lock was dated ahead of the clock.
- A save that was written is no longer reported as failed because its lock couldn't be removed, and saves no longer leave a file
  each in `.dodd/locks/old/`.
- Beside Dodd 0.66.3 or older on the same workspace, a save can still be lost: on another system the older version takes the lock
  over at once, and on the same system one that was paused for more than a minute in the middle of a save writes over the later one.
- `lessons.mjs approve <id>` says that the current set must be approved first when no lesson is approved on this machine yet.
  Before, it said that nothing waits for approval.
- A roadmap step whose task key two tasks have is no longer called missing: the page and Library Health say that the key isn't unique.
