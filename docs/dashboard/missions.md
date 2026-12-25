# Missions `/missions`, `/missions/<slug>`

- **The list:** checkpoints done, last activity, whether an agent works on it, what waits for you, status. Address: `q`, `project`, `status`, `sort`.
- **Last activity** is the latest of its tasks, its session logs and its own dates. A copy, a checkout or a change of status makes nothing look new.
- **Status** is a button: it changes that one line of the README, after you confirm.
- **Checkpoints** are the steps of the roadmap streams that name this mission; nothing is stored twice. A stream without a mission belongs to its roadmap's only one.
- **Its own page** has the README beside the work. `#waiting`, `#checkpoints`, `#tasks` and `#readme` lead to the parts.

**Which tasks belong to it:** those whose `links` have `[[<the mission's folder name>]]`, those whose `project` is that name, and those without a mission whose project's `link` is this mission. `project: <KEY>` in the README puts the mission under a project.
