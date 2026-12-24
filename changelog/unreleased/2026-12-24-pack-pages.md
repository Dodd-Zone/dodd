---
type: Changed
summary: "Pages of a pack: a new frame with tabs, documents as high as their content, working links, and a clear word when something can't be read."
---

## What changed

A page that a pack brings has the look of the other pages: the way back to the pack, the pack's pages as tabs, and what the page is about.

- A document that a pack wrote is as tall as its content, so it has no second scrollbar. One with styles that use the height of its window (`100vh`) has the height of the browser's window and scrolls inside, as a project's own report does. How old it is stands above it, and Reload reads it again.
- Links in a document work: a page of Dodd opens in the dashboard, an `https` address in a new tab. A document still runs no script and asks no other address.
- A page says the difference between "not written yet", "can't be read", "not installed" and "not found". While the settings or a file of a pack can't be read, it no longer says that the page is missing, and a source is called "not installed" only when everything that could have it was read.
- The records on a pack's page, such as Worktrees, and the sources under System > Jobs stand in the list of the other pages: with a search, 50 rows at a time, and Tab leaves it. `?tab=<source>&filter=<id>` still works, and `tab` now shows that source alone.
- An open pack in System > Versions and updates names its cards for the former start page, which no page shows.

For authors of packs: colours that a document doesn't set are those of the dashboard, so text without a colour is readable on the dark ground. A chip in a provider's table, and a task chip from `taskChips`, may have the tone `running`, for something that is still going on. A core up to v0.65 refuses a table or a task chip with it, so a pack that sends it needs a later core in `host.core`. The open task shows a task chip as words, whatever its tone. A column's `mono`, `dim` and `optional` are still accepted and change nothing.
