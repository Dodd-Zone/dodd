---
type: Fixed
summary: "Codex's config.toml stays valid with settings of your own in it, and your status line survives an undo and a move of the core"
---

## What changed

- **Codex, `config.toml`:** when `mcp_servers` or `shell_environment_policy` is written on one line (`mcp_servers = { ... }`), sync added a second table and Codex could no longer read the file. Sync now stops and says how to write it.
- **Codex, your own keys under `[mcp_servers.dodd]`:** a list over several lines, for example `enabled_tools`, is kept whole, and so is the approval of each tool (`[mcp_servers.dodd.tools.<name>]`).
- **Attach:** a run that was cut off halfway can be taken back. Your earlier values are in a file of their own, `dodd-attach-before.json` in the same home, readable for you alone.
- **Claude Code's status line:** `--undo` leaves one alone that you chose after the sync. When the core moves to another folder, your own line stays inside Dodd's.
