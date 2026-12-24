// A page that a pack brings (/packs/<pack>/<page>, frame 0065): around it its name, its pack and the pack's other pages, which are known
// before anything is read, and in it either what the pack wrote last or the records of its sources.
// Pinned by scripts/pack-page.selftest.ts.

import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import { toHealthSources } from "@/lib/data/health-sources";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { contributions, shutModules } from "@/lib/data/contributions";
import { buildPackSources } from "@/lib/data/inbound";
import { readPackSnapshot, type PackSnapshot } from "@/lib/data/pack-snapshot";
import { listPacks, type PackPage } from "@/lib/data/packs";
import { bare } from "@/lib/data/version-sources";
import { packStates } from "@/lib/pack-state";
import { pageLoader } from "./page-view";
import { firstNames } from "./words";

export interface PackPageAround {
  id: string;
  label: string;
  description: string | null;
  pack: { id: string; label: string };
  /** Every page of the pack, this one too. */
  pages: { id: string; label: string; href: string }[];
}
export type Why = { kind: "not installed" | "off" | "unread"; reason: string };
export interface PackPageBody {
  /** The pack writes this page itself. */
  own: boolean;
  /** Null: it has not written one yet. */
  snapshot: PackSnapshot | null;
  sources: PulseHealthSource[];
  /** Sources that the page names and no module that runs has. */
  absent: string[];
  /** What of that is known. `not installed` is said only when everything that could have them was read, and no pack is off or held. */
  why: Why;
}

const find = (packId: string, pageId: string): { around: PackPageAround; page: PackPage } | null => {
  const pack = listPacks().find((p) => p.id === packId);
  const page = pack?.pages.find((p) => p.id === pageId);
  if (!pack || !page) return null;
  return {
    page,
    around: { id: page.id, label: page.label, description: page.description ?? null, pack: { id: pack.id, label: pack.label }, pages: pack.pages.map(({ id, label, href }) => ({ id, label, href })) },
  };
};

/** Null when no pack that runs has this page. */
export const packPage = (packId: string, pageId: string): PackPageAround | null => find(packId, pageId)?.around ?? null;

const GONE: Why = { kind: "not installed", reason: "No module that is installed has this source." };
export const NO_BODY: PackPageBody = { own: false, snapshot: null, sources: [], absent: [], why: GONE };

/** The packs that are installed and don't run. It throws where the packs can't be read. */
export const stoppedPacks = (): string[] => packStates(ROOT, WORKSPACE_ROOT).filter((p) => p.state !== "active" && p.state !== "legacy").map((p) => p.id);

/** Why no module that runs has a source. */
function whyAbsent(): Why {
  const unread = (reason: string): Why => ({ kind: "unread", reason: `Whether a module here has it is not known: ${reason}` });
  if (contributions().sourcesUnread || shutModules()) return unread("a pack or a file of a module can't be used, or what it declares isn't valid. Versions and updates names a file that can't be read.");
  try {
    const stopped = stoppedPacks();
    return stopped.length ? { kind: "off", reason: `No module that runs here has this source. It may be in a pack that doesn't run: ${firstNames(stopped)}.` } : GONE;
  } catch {
    return unread("the packs can't be read.");
  }
}

/** What a reader says about a file has the file's place on this PC, and a parser quotes what is in it. */
const inWords = (text: string | null | undefined) => text && text.split("\n").map(bare).join("\n");

export const loadPackPage = pageLoader<PackPageBody, [string, string]>("This page", NO_BODY, async (packId, pageId) => {
  const page = find(packId, pageId)?.page;
  if (!page) throw new Error("The pack does not have it any more.");
  if (page.snapshot) return { ...NO_BODY, own: true, snapshot: readPackSnapshot(page.module, page.id) };
  const read = await buildPackSources(page.sources);
  // Before a sentence is made of it: `bare` looks at a message as a whole, from its first word. The file can hold anything, so also what is no text.
  // A place in it can be one in any kind of file, not only in YAML.
  for (const s of Object.values(read.sources)) {
    const reason: unknown = s.fetchStatus?.reason;
    if (s.fetchStatus) s.fetchStatus = { ...s.fetchStatus, reason: typeof reason === "string" ? bare(reason.replace(/^(?:(?:[A-Z]\w*)?Error: )+/, "")).replace(/^It is not valid YAML(?= at )/, "It can't be read") : undefined };
  }
  const absent = page.sources.filter((id) => !read.tabs.some((tab) => tab.id === id));
  const why = absent.length ? whyAbsent() : GONE;
  return {
    ...NO_BODY,
    sources: (await toHealthSources(async () => read)).map((s) => ({ ...s, error: s.error && bare(s.error), detail: inWords(s.detail) })),
    absent,
    why,
    partial: absent.map((id) => ({ name: id, reason: why.reason })),
  };
});
