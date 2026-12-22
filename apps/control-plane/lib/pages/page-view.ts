// The loader contract of the page kit (blueprint 1.4). A page reads its data in one function, load<Page>, made with
// loadPage. It returns a plain view: the page's own fields, and beside them what could not be read (`partial`), the
// numbers (`counts`) and when it was read (`asOf`). It never throws: a read that fails is `error`, in the same shape as
// one missing part, so a page needs no try/catch and a failure can't look like an empty page.
// Pinned by scripts/page-kit.selftest.ts.

import { unstable_rethrow } from "next/navigation";
import { makeLogger } from "@/lib/logger";

/** One thing that could not be read. */
export interface PageError {
  /** A file, a folder, a record, or the page's data as a whole. */
  name: string;
  /** Why, in the words of whatever failed. */
  reason: string;
  /** It is one record of the page's list, so it can be counted: "2 notes could not be read". */
  item?: boolean;
}

/** A page's data. `null` in `counts` is a number that could not be read: never 0. */
export type PageView<T> = T & {
  partial: PageError[];
  counts: Record<string, number | null>;
  /** ISO time of the read: the page's "now", so that the server and the browser say the same. */
  asOf: string;
  /** Nothing could be read. The page's own fields are then blank. */
  error?: PageError;
};

const log = makeLogger("pages");

/** Read a page's data. `blank` is what its own fields hold when the read fails. */
export async function loadPage<T extends object>(
  name: string,
  blank: T,
  read: () => (T & Partial<Pick<PageView<T>, "partial" | "counts">>) | Promise<T & Partial<Pick<PageView<T>, "partial" | "counts">>>,
): Promise<PageView<T>> {
  const facts = () => ({ partial: [], counts: {}, asOf: new Date().toISOString() });
  try {
    return { ...facts(), ...(await read()) };
  } catch (err) {
    unstable_rethrow(err); // notFound() and redirect() are Next's own
    const reason = err instanceof Error ? err.message : String(err);
    log.error(`${name} could not be read`, { reason });
    return { ...blank, ...facts(), error: { name, reason } };
  }
}

/** What a Metric says beside a number: its change since yesterday, or that there is no earlier number yet. */
export function sinceYesterday(now: number | null, before: number | null | undefined) {
  if (now === null) return {};
  return typeof before === "number" ? { change: { by: now - before, since: "since yesterday" } } : { note: "No comparison yet" };
}
