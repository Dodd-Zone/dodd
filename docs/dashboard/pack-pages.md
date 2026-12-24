# A page of a pack: `/packs/<pack>/<page>`

This replaces the section "Pages of a pack" in [dashboard.md](../dashboard.md). How a pack declares a page is in
[modules-and-packs.md](../modules-and-packs.md) (`contributes.pages`).

Above the page stands the trail "System, <pack>, <page>". The pack leads to its open row in Versions and updates. A pack with more than
one page has them as tabs, and one with a single page has none. The title of the browser tab is "<page> · <pack> · System".

**What the page holds** is one of two things:

- **What the pack wrote itself** (`snapshot: true`): the document in a frame, how old it is, and Reload, which reads it again. The frame is
  as high as its document, at least as high as the room that is left in the window. A document that follows the height of its window
  (`100vh`) keeps that room and scrolls inside.
- **The rows of its sources** (`sources`), drawn as on System > Jobs. A source that a page lists is shown only there. The filters keep
  their address (`?tab=<source>&filter=<id>`).

**A document can run nothing.** The frame gives it the origin of the dashboard, so that the page can measure it, and never the right to
run scripts; the two must never stand together (`lib/snapshot-document.ts`). The document's own policy says it a second time: no script, no
form, no request to any address. Pictures have to be part of it (`data:`), and a font of its own is not loaded.

**Links in a document** are ordinary links. A page of Dodd opens in the dashboard, an `https` address in a new tab, and `#place` goes to
that place. Any other link does nothing.

**In place of the page:**

| When | What stands there |
| --- | --- |
| The pack has written nothing yet | "Mail has not written this page yet. It shows here as soon as the pack does." |
| The file is damaged, larger than 1 MiB, or can't be opened | An alert with the reason and Retry. After Reload the document from before stays under it |
| One of its sources is not installed | An alert that names it, and the rows of the others |
| None of its sources is installed | "Nothing to show", with their names |
| A source can't be read | An alert in that source's section |
| The pack is off, or can't be used | The pack's open row, which says why |
| Something that could name the page can't be read (the settings, the pack's folder, a file of a module) | The pack's open row, which says what can't be read |
| No pack here has the page | "Pack page not found", with the status 404 |

The pack's open row in Versions and updates leads to its pages, on a phone too.
