---
type: Changed
summary: "Roadmaps show dropped steps apart from done ones, and done asks for proof."
---

## What changed
- A step whose task was dropped read as done and raised the percentage. `dropped` is now a status of its own: it has its own count, outside done, the total and the open steps, on the Roadmap page, in the mission inspector and in `roadmap_list` and `roadmap_get`. `only_open` leaves it out.
- `roadmap_sync` writes `dropped` for a dropped task instead of `done`, and corrects steps an earlier sync marked done that way.
- A step that waits on something dropped is no longer released by itself. It says what was dropped, and stays blocked until that entry is removed.
- When a dropped task is reopened or finished later, its step stays dropped and shows as drift, so you can decide.
- `roadmap_step_update` refuses `done` until the step's note says `Proof:` and what was checked. Steps that are done without it still count and are marked: `unproven` in the tools, "No proof" on the page. A complete or archived roadmap isn't marked.

## Upgrade steps
- **Optional:** run `roadmap_sync` on an active roadmap to correct steps whose task was dropped. An older Dodd reads `dropped` in a stream file as `todo`, so after a rollback those steps show as open, and `roadmap_sync` there writes them as done. A `roadmap_sync` on this release corrects that.
