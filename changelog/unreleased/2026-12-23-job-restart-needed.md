---
type: Added
summary: "The data of the Jobs page says which jobs wait for a restart, because their definition was changed or added after Dodd started."
---

## What changed
- Dodd reads the definitions of the jobs once, when it starts. The page's data now names a job whose
  `config.yaml` was changed since then, and a job that was added. No page shows it yet.
- On or off, schedule, category, group and pause in `dodd.config.yaml`, and a job's `prompt.md`, still
  need no restart.
