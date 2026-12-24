---
type: Security
summary: "Pictures from other websites in a note load only after a click — rendered Markdown shows a box with the picture's description, its website and a Load picture button, and asks that website for nothing until the button is pressed. Pictures from the workspace, built-in `data:` pictures and pictures on the dashboard's own host load as before."
---

## What changed

- Pictures from other websites wait for a click wherever the dashboard renders Markdown: in a document in the Library, a roadmap's notes and a project source. A picture inside a line of text becomes a small button, and one inside a link gets its button beside the link.
- One press, by pointer or keyboard, loads that one picture. Nothing is remembered, so a reload asks again. A picture that fails says so and keeps its button.
- With `DODD_CSP=enforce` only `https:` pictures can load, as before.
- A loaded picture stays when the page around it changes.
- A picture from another website is asked for without the address of the dashboard.

## Upgrade steps

- **After:** open dashboard pages again in tabs that were open during the upgrade.
- **Verify:** open a document that has a picture from another website: it shows a box with a Load picture button.
