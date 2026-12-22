---
type: Fixed
summary: "Shared summaries and handoffs keep their session list — session_log_write refuses a rewrite that leaves out a session the file names."
---

## What changed
- A `summary.md` or `handoff.md` that names sessions besides the caller is replaced only by a text
  that names all of them. Otherwise the write is refused (also in a dry run), nothing changes, and
  the answer lists the missing ids. When the sessions of the file cannot all be read, the new text
  must also hold everything below its frontmatter unchanged, or the whole old text when its
  frontmatter cannot be read either.
- A log whose frontmatter is longer than 2000 characters no longer gets a second `session_id` row.
- A folder behind a link no longer hides a real folder that records the same session. When the only
  record is behind a link, naming a mission without one as `home` now works.
- A `home` written in another letter case than the mission folder (Windows, macOS) now takes the
  folder's own name, so a second write is no longer refused as another mission.
- A short name or a stream suffix in `home` is still refused, and no longer called a link.

## Upgrade steps
- **After:** restart sessions that run their own Dodd MCP server (`dodd-mcp --stdio`); `dodd update` restarts the shared one.
