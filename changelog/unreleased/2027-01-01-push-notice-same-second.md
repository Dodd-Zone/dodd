---
type: Fixed
summary: "The notice about a failed or stopped push goes after a git push by hand, also one within the same second or after the clock was set back."
---

## What changed

- Overview showed the notice on after a good `git push` by hand that came within the same second as the failure, or after the computer's clock was set back. It goes now.
- It also stays, as it should, for a failure that came after a push, also when the clock was set back in between.
- With Git's `log.showSignature` on, the notice goes too. Git then checks signatures while Overview reads the log, which could take longer than Overview waits.

## Upgrade steps

None.
