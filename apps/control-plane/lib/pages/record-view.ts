// One record, read by the same contract as a page (page-view.ts): it never throws, `partial` names what could not be read, and
// `missing` is a record that is not there, which is neither empty nor failed; `trashed` is its title where it lies in the trash. The record's own page calls the loader; the panel
// beside a list asks the route that recordRoute() makes of it. Pinned by scripts/page-kit.selftest.ts.

import { pageLoader, type PageView } from "@/lib/pages/page-view";

export type RecordView<T> = PageView<T> & { missing?: true; trashed?: string };

/** The loader of one kind of record: `load<Record>(id)`. `read` returns null where there is no such record, and `{ trashed: title }` for one in the trash. */
export function recordLoader<T extends object>(name: string, read: (id: string) => Promise<(T & Partial<Pick<PageView<T>, "partial">>) | { trashed: string } | null>): (id: string) => Promise<RecordView<T>> {
  // A failed read and a missing record have no fields: the kit draws the page's sections only from a view with neither.
  return pageLoader<T & { missing?: true; trashed?: string }, [string]>(name, {} as T, async (id) => {
    const found = await read(id);
    return found && !("trashed" in found) ? found : ({ missing: true, ...found } as T & { missing: true });
  });
}

/** The route a panel reads its record from: `export const GET = recordRoute(loadMission)`, asked with `?id=`. */
export const recordRoute = <T extends object>(load: (id: string) => Promise<RecordView<T>>) => async (req: Request) =>
  Response.json(await load(new URL(req.url).searchParams.get("id") ?? ""), { headers: { "Cache-Control": "no-store" } });
