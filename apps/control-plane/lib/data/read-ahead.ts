import "server-only";

// After a start: read the Library's documents once, in small portions between requests, so that the first
// page finds them read; then keep what was read (lib/data/kept.ts), at most once a minute. After that the
// same for Health, which needs the whole text of every note and its links, not only what a list shows.
// instrumentation.ts starts it before the server takes requests; not in next dev.

import { subscribe } from "node:diagnostics_channel";
import fs from "node:fs";
import { readdir } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";

import { coreVersion } from "@dodd/core-lib";
import { CACHE_ROOT, CONTENT_ROOT, DASHBOARD_DIR, OPS_RUNS_DIR, PORT, ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { contentModel } from "@/lib/content-model";
import { lastContentChange } from "@/lib/content-watch";
import { markNotesReadAhead, readDoc, readListing } from "@/lib/data/doc-cache";
import { checkFileLinks } from "@/lib/data/file-links";
import { readsWhole } from "@/lib/data/health-notes";
import { keepDocuments, saveKept } from "@/lib/data/kept";
import { taskStore } from "@/lib/data/tasks";
import { classifyItem, itemRoots } from "@/lib/scan";

/** After register() has returned and the server answers. */
const START_MS = 250;
const SAVE_MS = 60_000;
/** Deleted notes are looked for at least this often, also when no watcher saw anything. */
const RECHECK_MS = 60 * 60_000;
/** How long one portion may hold the process. */
const PORTION_MS = 8;
/** A response open for longer than this is a stream, not a page someone waits for. */
const PAGE_MS = 10_000;

const open = new Set<{ since: number }>();

function watchRequests(): void {
  subscribe("http.server.request.start", (message) => {
    const request = { since: Date.now() };
    open.add(request);
    (message as { response: ServerResponse }).response.once("close", () => open.delete(request));
  });
}

const answering = () => [...open].some((r) => Date.now() - r.since < PAGE_MS);
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** Gives the turn back and goes on when no page is waited for. */
async function nextTurn(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  while (answering()) await pause(20);
}

/** To be awaited before each document: passes at once until the portion is used up. */
function portions(): () => Promise<void> {
  let since = -Infinity;
  return async () => {
    if (performance.now() - since < PORTION_MS) return;
    await nextTurn();
    since = performance.now();
  };
}

/** Every .md below the Library's folders and ops-runs/, read as the lists read it. Returns their paths, and those of the notes that
 *  only Health reads, such as a session's full log. */
export async function readAhead(): Promise<Set<string>> {
  const between = portions();
  const seen = new Set<string>();
  const model = contentModel();
  const walk = async (dir: string, prefix: string, wanted: (rel: string) => boolean): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const abs = path.join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && !entry.name.startsWith(".")) await walk(abs, rel, wanted);
      } else if (entry.isFile() && entry.name.endsWith(".md") && !seen.has(abs)) {
        if (wanted(rel)) {
          await between();
          seen.add(abs);
          readListing(abs);
        } else if (readsWhole(rel, model)) seen.add(abs);
      }
    }
  };
  for (const root of itemRoots()) await walk(root.dir, root.prefix, (rel) => !!classifyItem(rel, model));
  // The reports list also shows what the Library does not classify.
  if (fs.existsSync(OPS_RUNS_DIR)) await walk(OPS_RUNS_DIR, "ops-runs", () => true);
  return seen;
}

/** What Health reads: the tasks (Today and Tasks need them as well), these documents whole, then the links of all of them. All
 *  stay by the file's dates, so the page reads again only what changed. */
export async function readAheadForHealth(documents: Iterable<string>): Promise<void> {
  await nextTurn();
  // In one piece, as the first page would do it.
  try {
    taskStore().list();
  } catch {
    /* the pages say that the tasks can't be read */
  }
  const between = portions();
  for (const file of documents) {
    await between();
    readDoc(file);
  }
  await checkFileLinks({ sliceMs: PORTION_MS, turn: nextTurn });
  markNotesReadAhead();
}

/** Part of what tells one build's kept file from another's: a checkout can change without a new version. */
function buildId(): string {
  try {
    return fs.readFileSync(path.join(DASHBOARD_DIR, process.env.DODD_DIST_DIR || ".next", "BUILD_ID"), "utf8").trim();
  } catch {
    return "";
  }
}

// The code only, never the message: a message can name a private file.
const report = (what: string) => (error: unknown) => {
  const e = error as NodeJS.ErrnoException;
  console.warn(`[dodd] ${what} (the dashboard only reads more): ${e?.code ?? e?.name ?? "error"}`);
};

export function startKeptDocuments(): void {
  const version = coreVersion(ROOT);
  if (!version) return; // Nothing would tell another version's file apart.
  keepDocuments({
    file: path.join(CACHE_ROOT, "kept", `documents-${PORT}.json`),
    version: `${version}+${buildId()}`,
    workspace: `${WORKSPACE_ROOT}\n${CONTENT_ROOT}`,
  });
  watchRequests();
  // saveKept() throws only when it gives up.
  const failed = report("the list of documents could not be kept, not tried again until the next start");
  let saved = lastContentChange();
  let checked = Date.now();
  let busy = false;
  const save = async (recheck: boolean) => {
    // One at a time. What is skipped here counts as not looked for, so the next round does it.
    if (busy) return;
    busy = true;
    while (answering()) await pause(20);
    // Only a round that rechecks has looked for what changed.
    if (recheck) {
      saved = lastContentChange();
      checked = Date.now();
    }
    await saveKept({ recheck }).catch(failed);
    busy = false;
  };
  setTimeout(() => {
    void (async () => {
      const documents = await readAhead().catch(report("reading ahead stopped"));
      await save(true);
      // What was deleted or changed is looked for when the watchers saw something, and once an hour.
      setInterval(() => void save(lastContentChange() !== saved || Date.now() - checked >= RECHECK_MS), SAVE_MS).unref();
      if (documents) await readAheadForHealth(documents).catch(report("reading ahead for Health stopped"));
    })();
  }, START_MS).unref();
}
