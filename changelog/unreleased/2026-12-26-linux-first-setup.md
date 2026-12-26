---
type: Fixed
summary: "A first setup says what it did and what to do next — the workspace starts on `main`, a missing agent, a pack for another system, the log and a crashed launcher are named."
---

## What changed
- `dodd setup` starts a new workspace repository on `main`, whatever Git's `init.defaultBranch` says. Before, `commit-content` refused
  a workspace on `master`. A repository that is there already keeps its branch; the refusal now names the command.
- `dodd setup` says when it finds no agent, and how to connect one later. The pack question says where the packs are described.
- `dodd packs install`, and with it setup, refuses a pack that doesn't run on your system, such as the Health Widget on Linux.
  Before, it was installed and then held.
- `dodd logs` names `.dodd/dashboard.log`, where a dashboard that `dodd setup` or `dodd open` started writes on macOS and Linux.
- After a crash of the launcher, `dodd status` no longer shows its scheduler and MCP server as turned off by you, and no longer
  says "Health: ok". `dodd stop` still leaves such a dashboard alone; both name the command that ends it.

## Upgrade steps
- **Optional:** if `commit-content` says that your workspace is on `master`, run the `git checkout` command that it names.
