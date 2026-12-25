# Pages of a pack `/packs/<pack>/<page>`

How a pack declares a page: [modules-and-packs.md](../modules-and-packs.md) (`contributes.pages`). A page is one of two things.

**A document that the pack wrote** (`snapshot: true`), shown in a frame with its age and **Reload**.

- It runs nothing: no script, no form, no request. The frame has the dashboard's origin so that the page can measure it; that and the right to run scripts must never stand together (`lib/snapshot-document.ts`).
- Pictures must be inside it (`data:`); fonts of its own are not loaded. At most 1 MB.
- A page of Dodd opens in the dashboard, an `https` address in a new tab, `#place` goes to the place. Any other link does nothing.
- The frame is as high as the document. One that uses the window's height, or is taller than 20000 pixels, scrolls inside ([view-kit](../../packages/view-kit/README.md)).

**Rows of its sources** (`sources`), a group for each source, with search and filters (`?q=`, `?tab=<source>&filter=<id>`, `?row=<source>:<key>`). A row shows up to eight cells; its record shows all that the source sent. Commands are to be copied and never
run. A source that a page lists is shown only there.

**When something is missing,** an alert says which: not written yet, damaged, a source not installed or not readable, the pack off or held. Rows from before stay after a failed fetch, and a number that isn't known is never 0. A pack that is off shows its row in [Versions and
updates](versions.md) in place of the page; an unknown page is a 404.
