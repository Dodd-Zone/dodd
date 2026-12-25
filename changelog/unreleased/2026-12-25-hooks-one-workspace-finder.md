---
type: Changed
summary: "The stop check and the model advisor no longer treat Dodd's own code folder as a workspace."
---

## What changed

- The stop check and the model advisor find the workspace the way the lessons hook does. If Dodd's own code folder is your workspace, both are off now, without a message.
- If `DODD_HOME` names that folder while you work in another workspace, both now use the workspace you work in.
