---
type: Changed
summary: "Agents correct project knowledge and folder settings themselves, and ask you before they switch a pack."
---

## What changed
- **Project knowledge:** an agent can apply its own correction at once (`apply: true` at `knowledge_propose_update` and
  `knowledge_propose_related_update`). The history keeps the old text, says that an agent applied it, and offers
  **Propose restore** as before. What an agent leaves to you still waits in Review, and only you decline or ask for changes.
  Files with rules for agents, such as `AGENTS.md`, a skill or a lesson, always wait for you.
- **Folders on this computer:** in Claude Code an agent can edit a project's folders in `.dodd/machine.yaml`. It asks
  you before it changes anything else there, such as the switch of a pack.
- In Codex and Antigravity such a question would not reach you, so `.dodd/machine.yaml` stays blocked there: do that step
  in a Claude thread. The settings that switch Dodd's hooks on stay yours to change, by hand.
- An older Dodd shows an update that an agent applied as unavailable. The document itself keeps its text.
- The Dodd plugin is version 0.17.10.
