// A page that a pack brings (/packs/<pack>/<page>, frame 0065): around it its name, its pack and the pack's other pages, which are known
// before anything is read, and in it either what the pack wrote last or the records of its sources.
// Pinned by scripts/pack-page.selftest.ts.

import type { PulseHealthSource } from "@/components/pulse/HealthSources";
import { toHealthSources } from "@/lib/data/health-sources";
import { buildPackSources } from "@/lib/data/inbound";
import { readPackSnapshot, type PackSnapshot } from "@/lib/data/pack-snapshot";
import { listPacks, type PackPage } from "@/lib/data/packs";
import { pageLoader } from "./page-view";

export interface PackPageAround {
  id: string;
  label: string;
  description: string | null;
  pack: { id: string; label: string };
  /** Every page of the pack, this one too. */
  pages: { id: string; label: string; href: string }[];
}
export interface PackPageBody {
  /** The pack writes this page itself. */
  own: boolean;
  /** Null: it has not written one yet. */
  snapshot: PackSnapshot | null;
  sources: PulseHealthSource[];
  /** Sources that the page names and no module here has. */
  absent: string[];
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

export const NO_BODY: PackPageBody = { own: false, snapshot: null, sources: [], absent: [] };

export const loadPackPage = pageLoader<PackPageBody, [string, string]>("This page", NO_BODY, async (packId, pageId) => {
  const page = find(packId, pageId)?.page;
  if (!page) throw new Error("The pack does not have it any more.");
  if (page.snapshot) return { ...NO_BODY, own: true, snapshot: readPackSnapshot(page.module, page.id) };
  const read = await buildPackSources(page.sources);
  const absent = page.sources.filter((id) => !read.tabs.some((tab) => tab.id === id));
  return {
    ...NO_BODY,
    sources: await toHealthSources(async () => read),
    absent,
    partial: absent.map((id) => ({ name: id, reason: "No module that is installed has this source." })),
  };
});
