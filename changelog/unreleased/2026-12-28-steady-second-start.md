---
type: Fixed
summary: "A second start leaves a running development dashboard alone — on a port of its own it no longer restarts it, and the start no longer refuses or deletes anything for a wrong reason."
---

## What changed

On a port other than 38472 a source tree runs from `.next-launch-<port>`:

- `next.config.mjs` and `tsconfig.json` there are written only when what they say differs. Next restarts `next dev` on every write of its config, also one with the same text. A change of the dashboard's own config still arrives with the next start.
- Two starts at the same moment no longer refuse a junction that the other one is still making (Windows).
- After a copy that turned the links into real folders, the message names the whole folder.
- When that folder, or something the start writes in it, is a link that you made, the start refuses. Before, it could delete files where the link led.
