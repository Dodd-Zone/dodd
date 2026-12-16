---
type: Fixed
summary: "Dashboard: plain problem sentences with raw text folded away, count-only context lines, one Sessions time format, and phone sheets that keep focus"
---

## What changed

From the v0.61 post-landing design review (copy, dates, sheets and controls):

- **Inbound and Dodd status** lead with one plain sentence for a source or pack problem; the tool's or validator's own text sits in a collapsed "Details" fold (Inbound error card, the Inbound problem line, the Status "Not compatible" and "Note" rows). The problem line uses the sans font.
- **Top-bar context lines** on Inbox, Task settings and a project page are short counts ("15 notes · Inbound is separate", "3 projects · 3 statuses · 3 priorities", "5 open · 1 done · 1 decision"); the sentences moved into a "How this works" fold on the page, and a project's repositories into its meta row.
- **Sessions** prints every time in the list's format on the workspace's clock ("08:14", "6 Dec, 19:40"), the detail pane and its tool calls included.
- **Phone and tablet inspectors** make the page behind them `inert` while open, so nothing behind a sheet takes focus or reaches a screen reader.
- **Phone rows of pack tables** (a provider table whose only row action is Details, such as Worktrees) size by their content, and the whole row opens Details, with a chevron at the right. Inbound rows are unchanged.
- **Missions** "Project" filter and a project page's "Switch project" use the dashboard's dropdown instead of the browser's native list.
- Smaller fixes: Inbound opens on the first source with records; tab titles use the visible tab labels ("System · Dodd status", "Knowledge · Next steps"); the card inspectors put ✕ at the right; shorter placeholders on Missions and quick add; an empty workspace's Tasks says "No tasks yet"; pack snapshot empty states say "pack".
