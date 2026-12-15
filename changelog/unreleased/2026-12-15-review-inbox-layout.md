---
type: Fixed
summary: "On laptop screens Activation shows the added command first, Inbox and Projects keep their inspector buttons on screen, and a new lesson gets the reading width."
---

## What changed
- Review > Activation: a check's inspector leads with what changed: "1 added · verify.deep", a command changed in place ("1 changed · verify.full", old and new), a repeated or removed command, or "Order changed", with a link to the full comparison in execution order. The lists are compared with repeats counted. At 1280x720 the change is readable before the confirmation.
- Inbox (above 1240px): the page fills the window under the top bar. The note list and the inspector share the height left under capture and search, each scrolling on its own, so Archive note and Process note stay on screen. On a window too short for that, the register keeps 360px and the page scrolls.
- Projects (above 1240px): the inspector is at most as tall as the visible page, so Open project stays on screen and the inspector body scrolls.
- Review > Lessons: a new lesson says "No approved version" once and lists each field with its proposed value, instead of a narrow column beside repeated "(not approved)" cells; a field the new lesson lacks reads "(not set)". "Live now" moves below the comparison when the pane is narrower than 960px.
- The e2e harness gains a 1280x720 viewport (`low`) for layout checks.
