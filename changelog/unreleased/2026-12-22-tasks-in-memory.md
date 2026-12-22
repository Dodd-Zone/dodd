---
type: Changed
summary: "Pages with tasks load faster — an unchanged task file is no longer read and parsed again."
---

## What changed
- The task list keeps what it parsed of each task file in memory and reads a file again as soon as its
  modification date, change date, size or file number differs. A file changed less than 2 seconds before it
  was read is not kept, and nothing is kept across a clock that was set back. This holds in the dashboard and
  in the task tools of the MCP server.
- Whatever writes a task still reads the files from disk: saving, deleting and restoring a task, saving the task
  settings, counting a new key, and tying a question or an answer to its task.
