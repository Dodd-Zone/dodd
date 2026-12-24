# Lists and their records: the page kit

A page with a list is a `ListPage` (`components/page/`); its data comes from one `pageLoader`
(`lib/pages/page-view.ts`). A record that opens from it is described once, in a `RecordKind`, and
stands beside the list from 1241px, as a sheet from 761px, as the page itself on a phone, and at an
address of its own:

```tsx
// lib/pages/missions.ts, and app/api/missions/record/route.ts: export const GET = recordRoute(loadMission);
export const loadMission = recordLoader("mission", (slug) => …); // null: there is no such mission

const MISSION: RecordKind<Mission, MissionRow> = {
  noun: "mission", param: "mission", from: "/api/missions/record", page: (slug) => `/missions/${slug}`,
  all: { href: "/missions", label: "All missions" },
  of: (row) => row.slug, known: (row) => ({ title: row.title }), header: (m) => ({ title: m.title, recordKey: m.project }),
  sections: (m, at) => <PanelSection title="Checkpoints" {...at}>…</PanelSection>,
};
const mission = useRecordPanel(MISSION);
<ListPage … row={(m, clock) => <MissionRow key={m.slug} {...clock} {...mission.link(m.slug)} />} record={mission.record} panel={mission.panel} />

// The same sections at an address of their own. A server page can't pass functions, so this stands in the client file beside MISSION:
export const MissionPage = ({ slug, view }: { slug: string; view: Loading<Mission> }) =>
  <RecordPage kind={MISSION} id={slug} view={view} trail={(m) => [{ href: "/missions", label: "Missions" }, …]} />;
// app/missions/[slug]/page.tsx
const slug = idOf((await params).slug); // Next hands "%20" over as it stands
return <MissionPage slug={slug} view={loadMission(slug)} />;
```

- **The kit does the rest:** the address and Back, the open row, ↑/↓ (which replace the history entry), focus and scroll,
  and loading, missing, failed and partly read. The record is read again whenever its list is.
- **A change** goes through `useChange()`: `await change(() => moveMission(…))`. Afterwards the record, its row and the
  counts are read again, also after a failure and when somebody has moved on meanwhile; a failure is then a toast. What takes the record
  away closes it with `useContext(RecordContext).leave()`, on its own page to the list. A title that can be
  edited is the kind's `rename`, decided for each record: `(task) => (task.owner === "me" ? (title, before) => … : undefined)`; `before`
  is the title that stood there when the editing began, for the route to refuse when it is another one by now.
- **While the dashboard is away the page stays**, with what was typed: Next would load the whole page anew and end on the browser's own error.
  So a change is never followed by `router.refresh()` itself. Outside of `useChange()` it is `refreshWhenBack(router)` (`components/page/use-refresh.ts`),
  which asks for the dashboard first and reads the page again as soon as it answers. A new version of the dashboard loads the whole page, so that waits
  while a form holds typed text (`useLeaveGuard()`). `refreshWhenBack(router, true)` is for a press of Refresh: there the browser asks.
- **A control in the header**, such as a status that is a button, is what `header` returns as `status`: a component of its own,
  so that it can call `useChange()`.
- **On a page that is no list** the record lies over it, on a phone it is the page: `const task = useRecordPanel(TASK, { form: "sheet" })`,
  `task.go(id)` to open it and `{task.panel}` anywhere in the page's first element (`app/page-kit-record/over`).
- **The footer** stays in view: `<RecordFooter>` in a section puts a decision or Delete there. A `<DraftBar>` goes there by itself.
- **A form** is `const { values, set, save, bar } = useDraft(stored, names, (changed, from) => …)` with a `<DraftBar bar={bar} />`: `stored` is
  what was read, `names` what the bar calls each field, `changed` only the fields that were changed. **Every page passes `from`
  on**, which is what stood in those fields when somebody began to type, and its route refuses when something else stands there by now
  (`if_updated` for a task, `expected` elsewhere). Without that a save replaces what another window or an agent wrote, and nobody sees it.
- `useDraft(…, { keep: "task:T-0004" })` keeps what is typed in the browser until it is saved or discarded, for what is long to type. Leaving
  then asks nothing.
- What is typed stays through every reading, a failed save and a record that is gone, a field that was
  changed elsewhere is named before it is replaced, and leaving asks first: a link, Back, another record, a key, closing the
  window. Such a question is `askDiscard()` (`components/shell/AppDialog.tsx`): **Keep editing** is its main button. A text that is kept by
  its record (`useTyped` in `lib/typed-text.ts`), such as the note of a decision, needs no question; `useKeptText` keeps another build from being loaded while it stands in the page. Code that navigates by itself calls `leave(() => router.push(…))` (`components/shell/leave-guard.ts`).
- **The trash**: a loader that finds the record there returns `{ trashed: title }`, and the kind's `restore(id)` takes it out again.
- **What the kit decides for every page:** the toolbar and a group's header count what is found, drawn already or not (a `count` that
  `groups.head` returns only says that there is one); beside an open record the toolbar stays in view; Enter on a row leads to the title
  of its record, Escape back to the row. A page gives the times in its rows `exact="row"`, and leaves out a button that can do nothing now.
  Groups that are for information only can be folded at first (`groups.folded`, with `keep`); a search or a filter opens them.
  A filter named `project` shows the names of the projects beside their keys. The `title` (or `name`) of the open row is what the browser's tab says, also after a new reading and for a row that the filters leave out; a record panel says the title of its `header`. The page needs a `<RecordTitle />`.
  A link with a value that a filter doesn't have finds nothing, and the list says which.
- **What waits and who works** is `const ties = useTies()`: `<TiesNote ties={ties} asOf={asOf} sources={[…]} />` in the page's `notes` (it names a source that
  can't be read only when it is one of `sources`: those that can belong to a record of this page), `ties.now` in its
  rows, and `TiesContext` for the record. It is read after the page, with every reading of it and once a minute.
- **Links to other records** are `<LinkedRecords links={[{ what: "Project", label, href }]} />`, the last section.
- **A tab** inside a page replaces the history entry (`PageTabs`), so Back leaves the page. The tabs of a project don't: each is a page of its own.
- **A toast** is `toast("Archived")` from `components/shell/ToastHost.tsx`, on any page.

`app/page-kit-record` is the example, with made-up records, and `e2e/lib/record.mjs` has the checks that the
browser test of every such page runs.

<!-- WAVE: to be merged into the text above -->

# The page kit: tabs and Back

This text belongs to [Lists and their records: the page kit](../dashboard.md#lists-and-their-records-the-page-kit) and is put together
with it before the release. It replaces the line "**A tab** inside a page replaces the history entry" there. Until then it counts where the two differ.

- **A change of tab replaces the history entry**, so Back leaves the page, however many tabs somebody has looked at: the tabs under the
  top bar (`DestinationTabs`), those of a project with its number cards and "All …" links (`TabLink`), links in a
  `Segmented`, and `PageTabs`. A link to another page is a plain `Link` and adds an entry, and so does a filter (`FilterChips`, the toolbar).
- **With a record open beside the list, the tab takes the entry of the record.** Opening the record had added one, so Back then leads to
  the tab before, without the record, and only the next Back leaves the page. This is accepted: whoever goes on to another tab is done with the record.
- **Two tabs can so have the same entry one after the other.** What a page keeps by its entry in the history has to say which address it is
  of, too. The kit does that for the place in a list (`components/page/use-list-focus.ts`): the next tab doesn't begin where the last one was scrolled to.
- The tabs under the top bar add an entry on a page that is no tab itself, and while the page of the destination is still on its way: replacing would
  take the entry of the page that is open.

Pinned by `scripts/tabs-history.selftest.ts` and, in a browser, by `record.tabs`, `project.tabs`, `project.typed` and `context.source`.
