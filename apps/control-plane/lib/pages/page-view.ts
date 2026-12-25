// The loader contract of the page kit (blueprint 1.4). A page's data has one loader, made with pageLoader. It returns a
// plain view: the page's own fields, and beside them what could not be read (`partial`), the numbers (`counts`) and when it
// was read (`asOf`). It never throws: a read that fails is `error`, in the same shape as one missing part, so a page needs
// no try/catch and a failure can't look like an empty page.
//
// A page does not wait for its loader. It hands the promise on (<ListPage view={loadX()}>), so its title, tabs and toolbar are
// sent first. For the same reason notFound() and redirect() have no effect in the loader of such a page: the answer is on its way.
// The page decides that itself, before it hands the loader on; only a page that awaits its loader can leave it to the loader.
// Pinned by scripts/page-kit.selftest.ts and scripts/page-reads.selftest.ts.

import { cache } from "react";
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
  /** What the sentence above a list calls it together with others that are said the same: "3 session logs". Without it, its name. */
  said?: string;
  /** It is about a roadmap, so checkpoints of missions may be missing, whatever it is named by. */
  roadmap?: boolean;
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
type Read<T> = T & Partial<Pick<PageView<T>, "partial" | "counts">>;

const log = makeLogger("pages");

/**
 * Lets the page go out. Most of today's sources read files without giving way, and nothing else runs until they are done, also not
 * the rendering of the title. It takes many short turns and the time to press and send the first part.
 */
async function sendFirst(): Promise<void> {
  const from = performance.now();
  for (let turn = 0; turn < 40 || performance.now() - from < 10; turn++) await new Promise((go) => setImmediate(go));
}

/**
 * The loader of a page: `load<Page>(params)`. Within one request a second call with the same (plain) params is the same read, so the
 * heading, the metadata and the list can each ask for it. `blank` is what the page's own fields hold when the read fails.
 */
export function pageLoader<T extends object, P extends (string | number | undefined)[]>(name: string, blank: T, read: (...params: P) => Read<T> | Promise<Read<T>>): (...params: P) => Promise<PageView<T>> {
  return cache(async (...params: P) => {
    const facts = () => ({ partial: [], counts: {}, asOf: new Date().toISOString() });
    await sendFirst();
    try {
      return { ...facts(), ...(await read(...params)) };
    } catch (err) {
      unstable_rethrow(err); // notFound() and redirect(), for a page that awaits its loader
      const reason = err instanceof Error ? err.message : String(err);
      log.error(`${name} could not be read`, { reason });
      return { ...blank, ...facts(), error: { name, reason } };
    }
  });
}

/** What a Metric says beside a number: its change since yesterday, or that there is no earlier number yet. */
export function sinceYesterday(now: number | null, before: number | null | undefined) {
  if (now === null) return {};
  return typeof before === "number" ? { change: { by: now - before, since: "since yesterday" } } : { note: "No comparison yet" };
}
