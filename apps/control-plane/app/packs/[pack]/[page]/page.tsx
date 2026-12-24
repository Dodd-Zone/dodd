// A page that a pack brings (/packs/<pack>/<page>, contributes.pages of one of its modules). In place of a page of a pack that does not run
// stands what System > Versions and updates says of that pack; a pack or a page that is not there is this segment's 404 (not-found.tsx).
// The filters of a source's table carry `?tab=<source>&filter=<id>`; the first value of each counts, as on Inbound.

import { notFound } from "next/navigation";
import { PackPage } from "@/components/packs/PackPage";
import { StoppedPack } from "@/components/versions/version-kind";
import { NOT_FOUND_TITLES, packPageName, pageMeta } from "@/lib/page-titles";
import { loadPackPage, packPage } from "@/lib/pages/pack-page";
import { loadVersion } from "@/lib/pages/version";
import { idOf } from "@/lib/pages/words";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
type Params = Promise<{ pack: string; page: string }>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The page, or what stands in its place. It is known before the answer goes out, and with it whether the answer is a 404. */
async function look(params: Params) {
  const { pack, page } = await params;
  const [packId, pageId] = [idOf(pack), idOf(page)];
  const around = packPage(packId, pageId);
  if (around) return { packId, pageId, around };
  const stopped = await loadVersion(packId);
  // One that runs has no such page, if everything that could name the page was read. If not, its open row says what was not.
  const none = stopped.missing || stopped.kind === "core" || (stopped.kind === "pack" && !stopped.pagesUnread);
  return { packId, pageId, stopped: none ? null : stopped };
}

export default async function Page({ params, searchParams }: { params: Params; searchParams?: Promise<Query> }) {
  const { packId, pageId, around, stopped } = await look(params);
  if (around) {
    const query = (await searchParams) ?? {};
    return <PackPage key={`${packId}/${pageId}`} around={around} view={loadPackPage(packId, pageId)} query={{ tab: first(query.tab), filter: first(query.filter) }} />;
  }
  if (!stopped) notFound();
  return <StoppedPack id={packId} view={stopped} />;
}

export async function generateMetadata({ params }: { params: Params }) {
  const { packId, pageId, around, stopped } = await look(params);
  if (!around && !stopped) return { title: NOT_FOUND_TITLES.packPage };
  const named = around && { id: `${packId}/${pageId}`, title: packPageName(around.label, around.pack.label) };
  return pageMeta(`/packs/${encodeURIComponent(packId)}/${encodeURIComponent(pageId)}`, {}, named);
}
