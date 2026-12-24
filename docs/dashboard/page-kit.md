# The page kit: tabs and Back

This text belongs to [Lists and their records: the page kit](../dashboard.md#lists-and-their-records-the-page-kit) and is put together
with it before the release. It replaces the line "**A tab** inside a page replaces the history entry" there. Until then it counts where the two differ.

- **A change of tab replaces the history entry**, so Back leaves the page, however many tabs somebody has looked at: the tabs under the
  top bar (`DestinationTabs`), those of a project with its number cards and "All …" links (`TabLink`), the sources of Inbound, links in a
  `Segmented`, and `PageTabs`. A link to another page is a plain `Link` and adds an entry, and so does a filter (`FilterChips`, the toolbar).
- **With a record open beside the list, the tab takes the entry of the record.** Opening the record had added one, so Back then leads to
  the tab before, without the record, and only the next Back leaves the page. This is accepted: whoever goes on to another tab is done with the record.
- **Two tabs can so have the same entry one after the other.** What a page keeps by its entry in the history has to say which address it is
  of, too. The kit does that for the place in a list (`components/page/use-list-focus.ts`): the next tab doesn't begin where the last one was scrolled to.
- The tabs under the top bar add an entry on a page that is no tab itself, and while the page of the destination is still on its way: replacing would
  take the entry of the page that is open.

Pinned by `scripts/tabs-history.selftest.ts` and, in a browser, by `record.tabs`, `project.tabs`, `project.typed` and `context.source`.
