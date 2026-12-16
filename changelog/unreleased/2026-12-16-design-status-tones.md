---
type: Fixed
summary: "One status vocabulary across pages: late is amber, Active is blue, Pending waits, and the Library title gets its width back."
---

## What changed
Fixes from the v0.61 post-landing design review (status tones, tags and tables):
- Status: the release-check caption above the Versions table keeps the section's inner padding.
- Library: Document is the only flexible column again; Type, Status and Updated are narrower, the
  actions column is about 120 px, and Status drops out where the list pane is narrow (beside the reader
  below about 1536 px).
- Projects: a project's status is the kit status tag (Active in the doing tone, Paused waiting, Archived off).
- Roadmap detail: a linked task is its key plus a status tag, with no outline; steps say "Doing", not "In progress".
- Review: Pending is amber (waiting); New, Changed and Removed are to do, in the Lessons queue and the
  lesson inspector too; kind tags are neutral.
- Late and overdue are amber everywhere (due badges, the Overdue group, the Week Overdue column, the
  Today week line, Missions, Jobs). The Week columns use the tile radius, and Overdue has an amber edge with no tint.
- Roadmaps and Investigations use the shared table header (mono 12); Investigations' field labels are sentence case.
- Task label chips keep their 1 px border.
- Today's phone jump chips, the Review kind filter and the Library Register/Feed switch use Inter labels with mono counts.
