---
type: meta
title: Dodd itself
---

# Dodd itself

The record of Dodd's own work: setting it up, running it, improving it, and changing its code. The work Dodd stores for you (investigations, research, projects) lives in `missions/` and the rest of `content/`. This area is about the system.

| Folder | What goes in it | Main file |
|---|---|---|
| `initiatives/YYYY-MM-DD-<slug>/` | A piece of Dodd work with a goal and several sessions: a feature, a refactor, a migration. Statuses as for missions (`draft`, `active`, `complete`, `on-hold`). | `README.md` |
| `initiatives/<slug>/sessions/YYYY-MM-DD-<slug>/` | A session that advanced an initiative | `summary.md` |
| `sessions/YYYY-MM-DD-<slug>/` | A Dodd session with no initiative: setup, ops, a one-off fix | `summary.md` |
| `reviews/YYYY-MM-DD-<slug>/` | An improvement review (`dodd:improve`): the report, and the session's own log | `report.md`, `summary.md` |

Each folder's `_template/` shows the shape. `dodd:session-summary`, `dodd:handoff` and `dodd:improve` file here on their own; a session that advances an initiative goes under that initiative.

A core change itself is shipped with `dodd:ship` (the core's `docs/shipping.md`); its initiative here keeps the plan, the decisions and the sessions.

## Open

Loose Dodd to-dos that belong to no initiative. Bigger ones become an initiative or a task.

- [ ] 
