# Pages of a pack `/packs/<pack>/<page>`

A pack declares its pages in `contributes.pages`. Each stands in the host frame every pack
page shares: the trail to Versions and updates, the pack and its version, and About (its
record there) and its pages as one switch. Each shows the module sources it lists, drawn
as on System, or the snapshot the pack wrote. An unknown pack or page answers 404
with a page of its own that points to Versions and updates.
A source a page lists is shown only there. On a phone a pack page has a way back to
Versions and updates, and a table of records is a list of cards, as on Inbound. A snapshot
that failed, one not yet produced, and a page none of whose sources is installed
each use the state kit's error or empty block. A pack that is off or unusable
shows the same blocks instead of "not found".

On a phone, too, a pack's pages are reached from Versions and updates; More lists none.

<!-- WAVE: to be merged into the text above -->

# A page of a pack: `/packs/<pack>/<page>`

This replaces the section "Pages of a pack" in [dashboard.md](../dashboard.md). How a pack declares a page is in
[modules-and-packs.md](../modules-and-packs.md) (`contributes.pages`).

Above the page stands the trail "System, <pack>, <page>". The pack leads to its open row in Versions and updates. A pack with more than
one page has them as tabs, and one with a single page has none. The title of the browser tab is "<page> · <pack> · System".

**What the page holds** is one of two things:

- **What the pack wrote itself** (`snapshot: true`): the document in a frame, how old it is, and Reload, which reads it again. The frame is
  as tall as what is in it, by the rule of a project's own report: a document with styles that use its window (`100vh`, a height in percent on
  `html` or `body`, `position: fixed`) has the height of the browser's window and scrolls inside. So does one that is
  taller than 20000 pixels, or whose height never comes to rest ([view-kit](../../packages/view-kit/README.md)).
- **The rows of its sources** (`sources`), drawn as on System > Jobs. A source that a page lists is shown only there. The filters keep
  their address (`?tab=<source>&filter=<id>`).

**A document can run nothing.** The frame gives it the origin of the dashboard, so that the page can measure it, and never the right to
run scripts; the two must never stand together (`lib/snapshot-document.ts`). The document's own policy says it a second time: no script, no
form, no request to any address. Pictures have to be part of it (`data:`), and a font of its own is not loaded.

**Links in a document** are ordinary links. A page of Dodd opens in the dashboard, an `https` address in a new tab, and `#place` goes to
that place, `#` to the top. Any other link does nothing. A shadow root in a document (`shadowrootmode`) is not drawn.

**In place of the page:**

| When | What stands there |
| --- | --- |
| The pack has written nothing yet | "Mail has not written this page yet. It shows here as soon as the pack does." |
| The file is damaged, larger than 1 MiB, or can't be opened | An alert with the reason and Retry. After Reload the document from before stays under it |
| One of its sources is not installed | An alert that names it, and the rows of the others |
| None of its sources is installed | "Nothing to show", with their names |
| No module that runs has a source, and a pack is off or held | The same with "no module that runs here", and the packs that don't run |
| A file of a module, or its folder, can't be used, so nobody knows whether it has the source | An alert with the reason and Retry, and never "not installed" |
| A source can't be read | An alert in that source's section |
| The pack is off, or can't be used | The pack's open row, which says why |
| Something that could name the page can't be read (the settings, the pack's folder, a file of a module) | The pack's open row, which says what can't be read |
| No pack here has the page | "Pack page not found", with the status 404 |

The pack's open row in Versions and updates leads to its pages, on a phone too.
