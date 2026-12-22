---
type: Fixed
summary: "Three rare gaps in the shared session log rule are closed — session_log_write reads the caller's id in the whole frontmatter, asks to keep the old text for more forms of broken YAML, and takes back an unreadable old text."
---

## What changed
- A frontmatter longer than 2000 characters that lists sessions without the caller was written
  without the caller's id. It is now refused. A list without indent, over several lines or with
  comments that holds the caller is accepted, unless `session_id` names somebody else: then the
  refusal asks for a row with the caller's id.
- When the frontmatter of the file there is broken YAML, a session under an indented or quoted key,
  under `session_ids :` or in list rows below an inline id was not seen, and its text could be
  replaced. The old text now has to be kept.
- A text that starts with an unreadable old text and adds to it is accepted, and the refusal says to
  put new frontmatter above the old text.

## Upgrade steps
- **After:** restart sessions that run their own Dodd MCP server (`dodd-mcp --stdio`); `dodd update` restarts the shared one.
