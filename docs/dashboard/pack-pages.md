# Pages of a pack `/packs/<pack>/<page>`

How a pack declares a page is in
[modules-and-packs.md](../modules-and-packs.md) (`contributes.pages`).

Above the page stands the trail "System, <pack>, <page>". The pack leads to its open row in Versions and updates. A pack with more than
one page has them as tabs, and one with a single page has none. The title of the browser tab is "<page> · <pack> · System".

**What the page holds** is one of two things:

- **What the pack wrote itself** (`snapshot: true`): the document in a frame, how old it is, and Reload, which reads it again. The frame is
  as tall as what is in it, by the rule of a project's own report: a document with styles that use its window (`100vh`, a height in percent on
  `html` or `body`, `position: fixed`) has the height of the browser's window and scrolls inside. So does one that is
  taller than 20000 pixels, or whose height never comes to rest ([view-kit](../../packages/view-kit/README.md)).
- **The rows of its sources** (`sources`), in the list of the other pages: a group for each source with its age, and the source's own
  groups in it. It has a search, the sources and their filters, 50 rows at a time, and one stop for Tab on each row. A source that a page
  lists is shown only there. Under System > Jobs the same list has no search.
  - **A row** has its title and up to eight cells, fewer where the columns of all sources on the page together would take the title its place. It opens its record beside the list, on a phone in place of it, with everything that
    the source sent about it: what had no room in the row, what a cell says only in its tooltip, and the links, which the keys reach there. Commands are to be copied and never run.
  - **The address** keeps the search (`?q=`), the source and its filter (`?tab=<source>&filter=<id>`) and the open record
    (`?row=<source>:<key>`). `tab` shows that source alone.
  - **Git worktrees** come from every project. As long as nothing narrows the list, the source's line says "all projects".

**A document can run nothing.** The frame gives it the origin of the dashboard, so that the page can measure it, and never the right to
run scripts; the two must never stand together (`lib/snapshot-document.ts`). The document's own policy says it a second time: no script, no
form, no request to any address. Pictures have to be part of it (`data:`), and a font of its own is not loaded.

**Links in a document** are ordinary links. A page of Dodd opens in the dashboard, an `https` address in a new tab, and `#place` goes to
that place, `#` to the top. Any other link does nothing. A shadow root in a document (`shadowrootmode`) is not drawn,
and an `<iframe srcdoc>` is shown like a picture: it can't be pressed or scrolled, so give it its full height.

**In place of the page:**

| When | What stands there |
| --- | --- |
| The pack has written nothing yet | "Mail has not written this page yet. It shows here as soon as the pack does." |
| The file is damaged, larger than 1 MB, or can't be opened | An alert with the reason and Retry. After Reload the document from before stays under it |
| One of its sources is not installed | An alert: some of the page is missing, with the link "Look in Versions and updates". The rows of the others stay |
| None of its sources is installed | The same alert with "Nothing to show" |
| No module that runs has a source, and a pack is off or held | The same alerts with "It may be in a pack that doesn't run" |
| A file of a module, or its folder, can't be used, or a pack needs another version of Dodd, so nobody knows whether it has the source | An alert that says it can't be read, with the link and Retry, and never "not installed" |
| A source can't be read, was not fetched yet, or only in part | An alert under that source's name, and no number where it isn't known: its records are, or may be, missing, with Retry and what to do: the file or folder that Dodd may not open, the job to run or to turn on, what its fetcher lacks, or a newer version of the pack. The reason stands in "Details" |
| Its last fetch failed | The rows of before stay, with the failure beside its name and what to do under it. Without rows of before it can't be read, or was not fetched yet, and never has "0" |
| The pack is off, or can't be used | The pack's open row, which says why |
| Something that could name the page can't be read (the settings, the pack's folder, a file of a module) | The pack's open row, which says what can't be read |
| No pack here has the page | "Pack page not found", with the status 404 |

The ids of the missing sources, the reason and the packs that don't run stand in the alert's fold "Details".

The pack's open row in Versions and updates leads to its pages, on a phone too.
