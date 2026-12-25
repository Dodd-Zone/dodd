---
type: Added
summary: "The Roadmaps list and a roadmap's page say when a roadmap stands still."
---

## What changed

- An active roadmap where nothing has changed for more than 14 days says "No change since" and the day, on the Roadmaps list and in the head of its page. Before, only the brief of a session said it. While a file of the roadmap or the task of a step can't be read, it isn't said, because that may be what changed.
- Roadmaps changed at the same time are listed by name with numbers in their order: "Wave 2" before "Wave 10".
- A damaged roadmap file is no longer called "not valid YAML" when something else is wrong: a path that leads out of the roadmap's folder, a `roadmap.yml` that is no mapping, a file that the system refuses. A damaged `roadmap.json` is named with its line, and a section that can't be read says what to do.
- On a roadmap's page, a link to one of its streams written into a task's own text no longer takes you there a second time when you close the task.
- On a mission's page, the arrow of a step stands at the right edge of its card also where the list is narrow.
