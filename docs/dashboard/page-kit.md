# Lists and their records: the page kit

For who builds a page of the dashboard. A list is a `ListPage` (`components/page/`) with one `pageLoader` (`lib/pages/page-view.ts`). What opens from it is described once, in a `RecordKind`, and stands beside the list, over it, or as the page on a phone,
and at an address of its own. `app/page-kit-record` is the example to copy; `e2e/lib/record.mjs` has the checks for every such page.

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

**The kit does:** the address and Back, the open row, the keys, focus and scroll; loading, missing, failed and partly read; the numbers in the toolbar and the groups; the title of the browser's tab (the page needs a `<RecordTitle />`). A filter named `project` shows project names. A filter value that doesn't exist finds nothing,
and the list says which.

**You do:**

- **A change** through `useChange()`: `await change(() => moveMission(…))`. It reads record, row and counts again, also after a failure. What removes the record then calls `useContext(RecordContext).leave()`.
- **Never `router.refresh()`** by itself: with the dashboard away, the browser shows its own error page and typed text is lost. Outside `useChange()` use `refreshWhenBack(router)`.
- **A form** is `useDraft(stored, names, (changed, from) => …)` with a `<DraftBar>`. **Pass `from` on** (what stood there when the typing began), and let the route refuse when it is something else by now (`if_updated` for a task, `expected` elsewhere). Else a save overwrites what another window or an agent wrote, and nobody sees
  it. `{ keep: "task:T-0004" }` keeps long texts in the browser.
- **Code that navigates by itself** calls `leave(() => router.push(…))`, so that unsaved text is asked about.
- **A title that can be edited** is the kind's `rename`; a button in the header is `status` in what `header` returns, as a component of its own.
- **A decision or Delete** goes into `<RecordFooter>`. **Links to other records** are `<LinkedRecords>`, the last section. **A message** is `toast("Archived")`.
- **The trash:** the loader returns `{ trashed: title }`, the kind has `restore(id)`.
- **What waits, and who works:** `const ties = useTies()`, `<TiesNote ties={ties} asOf={asOf} sources={[…]} />` in `notes`; name only sources that can belong to this page.
- **On a page without a list:** `useRecordPanel(TASK, { form: "sheet" })`, `task.go(id)` and `{task.panel}`.
- **Two levels of groups:** a group whose `head` returns null has its rows under the outer header.

## Tabs and Back

- **A change of tab replaces the entry in the browser's history,** so Back leaves the page. A link to another page and a filter add an entry.
- **With a record open, the tab takes the record's entry:** Back then leads to the tab before, without the record.
- What a page remembers per history entry must also remember its address, because two tabs can share an entry.

Tests: `scripts/tabs-history.selftest.ts`, and in the browser the flows `record.tabs`, `project.tabs`, `project.typed` and `context.source`.
