---
type: Changed
summary: "Agents correct project knowledge themselves, and ask you before they turn a pack or Dodd's hooks on or off."
---

## What changed
- **Project knowledge:** an agent can apply its own correction at once (`apply: true` at `knowledge_propose_update` and
  `knowledge_propose_related_update`). The history keeps the old text, says that an agent applied it, and offers
  **Propose restore** as before. What an agent leaves to you still waits in Review, and only you decline or ask for changes.
- **Folders on this computer:** in Claude Code an agent can edit a project's folders in `.dodd/machine.yaml`. It asks
  you before it changes anything else there, such as the switch of a pack.
- **Dodd's hooks:** in Claude Code an agent that changes the settings that switch Dodd's hooks on asks you first, and the
  question names every change. Until now it was blocked.
- In Codex and Antigravity such a question would not reach you, so these steps stay blocked there: do them in a Claude
  thread.
- An older Dodd shows an update that an agent applied as unavailable. The document itself keeps its text.
- The Dodd plugin is version 0.17.10.
