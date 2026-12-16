---
paths:
  - "content/**"
---

# Dodd content conventions

Loaded when a session reads or writes a file under `content/`. Written by the core
(`templates/workspace/`); edit it here for this
workspace, and the core never overwrites it.

## Folder-first rule

**Every item gets its own folder with a `README.md` (or `summary.md` for sessions).** No flat `.md` files in content directories (the inbox and tasks are the exceptions). Evidence, screenshots and data live beside the main file. Templates too: `_template/README.md`.

| Item | Folder | Main file |
|------|--------|-----------|
| Mission (flat; status in frontmatter) | `content/missions/YYYY-MM-DD-<slug>/` | `README.md` |
| Session | `content/missions/<mission>/sessions/YYYY-MM-DD-<slug>/` | `summary.md` |
| Session with no other mission | `content/missions/general/sessions/YYYY-MM-DD-<slug>/` | `summary.md` |
| Decision / learning | `content/vault/{decisions,learnings}/<slug>/` | `README.md` |
| Lesson | `content/vault/lessons/<id>/` | `README.md` |
| Project | `content/projects/<slug>/` | `README.md` |
| Task (one file each) | `content/tasks/T-NNNN-<slug>.md` | |
| Brain-dump note | `content/inbox/<slug>.md` | |
| Job report, improvement review | `content/ops-runs/<job>/YYYY-MM/YYYY-MM-DD-<job>.md` | |
| Shareable outcome (written by Dodd; leave it as it is) | `content/outcomes/<store>/<id>.md` | |

## Lifecycle and kinds

- **Missions** go `draft → active → complete → on-hold`. The status is the `status:` field in the mission `README.md` frontmatter: edit it in place (the dashboard's status-changer does). A folder moves only with `ops/scripts/move-content.mjs` in the core (for example a session to the mission it belongs to), never by hand. Work on Dodd itself is a mission like any other.
- **Sessions:** under their mission's `sessions/`; with no mission, under `content/missions/general/sessions/`. An improvement review is a report in `content/ops-runs/`. There is no top-level `content/sessions/`. A session that crosses two missions is filed under the primary one, with a one-line pointer in the other's README.
- **Vault** entries are evergreen: update them, don't duplicate them. Cite where knowledge came from in a `sources:` list in the frontmatter (content paths, `[[links]]`, URLs; the core's `docs/lessons.md`, "sources"). `/library/health` flags sources that stop resolving.
- **Inbox** is zero-friction capture, Markdown only. Data dumps go in a mission's `evidence/`.
- **Known issues and tool gotchas** (`content/vault/learnings/known-issues/README.md`, `content/vault/learnings/mcp-integration-gotchas/README.md`) are searchable reference: read the entry a lesson points to, not the whole file.
