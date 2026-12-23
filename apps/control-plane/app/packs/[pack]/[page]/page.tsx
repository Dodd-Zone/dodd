// A pack page (/packs/<pack>/<page>): one a pack's module declares in
// contributes.pages, in the host frame (0188, 0181): the trail to Versions and updates and the pack, and
// About and its pages as one switch. It shows the module sources it lists, drawn as
// on System, or the snapshot the pack wrote. A pack that is turned off or
// unavailable says so in the same frame; an unknown pack or page is this segment's 404.
// The source tables' filter links carry `?tab=<source>&filter=<id>`; the page reads them
// (the first value of each wins, as on Inbound).

import { notFound } from "next/navigation";
import { HealthSources } from "@/components/pulse/HealthSources";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { PackAboutBody, PackHostBar } from "@/components/system/PackAbout";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks } from "@/lib/data/packs";
import { packStates } from "@/lib/pack-state";
import { readPackSnapshot, snapshotDocument } from "@/lib/data/pack-snapshot";
import { buildPackSources } from "@/lib/data/inbound";
import { toHealthSources } from "@/lib/data/health-sources";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PackPage({ params, searchParams }: { params: Promise<{ pack: string; page: string }>; searchParams?: Promise<Query> }) {
  const { pack: packId, page: pageId } = await params;
  const query = (await searchParams) ?? {};
  const pack = listPacks().find((p) => p.id === packId);
  if (!pack) {
    const row = packStates(ROOT, WORKSPACE_ROOT).find((p) => p.id === packId);
    if (!row) notFound();
    return (
      <div className="sys">
        <PageHeading title={row.id} sub={row.state === "disabled" ? "Turned off" : "Unavailable"} trail={[{ href: "/system?tab=versions", label: "Versions and updates" }]} />
        <div className="sys-body">
          <div className="pulse-page pk-hosted">
            <PackHostBar pack={{ id: row.id, label: row.id, version: row.version, pages: [] }} current={pageId} />
            <div className="pk-about-page">
              <PackAboutBody data={{ kind: "unavailable", row }} />
            </div>
          </div>
        </div>
      </div>
    );
  }
  const page = pack.pages.find((p) => p.id === pageId);
  if (!page) notFound();
  const snapshot = page.snapshot ? readPackSnapshot(page.module, page.id) : null;
  const health = snapshot ? [] : await toHealthSources(() => buildPackSources(page.sources));

  return (
    <div className="sys">
      {/* On a phone the description moves into the page, where it wraps in full. */}
      <PageHeading
        title={page.label}
        sub={page.description ? <span className="pk-page-sub">{page.description}</span> : undefined}
        trail={[{ href: "/system?tab=versions", label: "Versions and updates" }, { href: `/system?tab=versions&pack=${pack.id}`, label: pack.label }]}
      />
      <div className="sys-body">
        <div className="pulse-page pk-hosted">
          <PackHostBar pack={pack} current={page.id} />
          {page.description ? <p className="pk-desc">{page.description}</p> : null}
          <div className="pk-content">
            {snapshot ? (
              snapshot.status === "ready"
                ? <iframe title={page.label} sandbox="" referrerPolicy="no-referrer" srcDoc={snapshotDocument(snapshot.data.html)} style={{ width: "100%", height: "70vh", border: 0 }} />
                : snapshot.status === "error"
                  ? <ErrorBlock title={`${page.label} could not be read`} source={pack.label}>{snapshot.message}</ErrorBlock>
                  : <EmptyBlock title="This pack has not produced a snapshot yet">The page fills in when the pack writes one.</EmptyBlock>
            ) : health.length ? <HealthSources health={health} query={{ tab: first(query.tab), filter: first(query.filter) }} /> : <EmptyBlock title="No source of this page is installed">None of this page&apos;s sources ({page.sources.join(", ")}) are declared by an installed module.</EmptyBlock>}
          </div>
        </div>
      </div>
    </div>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ pack: string; page: string }> }) {
  const { pack, page } = await params;
  const host = listPacks().find((p) => p.id === pack);
  const known = host ? host.pages.some((p) => p.id === page) : packStates(ROOT, WORKSPACE_ROOT).some((p) => p.id === pack);
  return known ? pageMeta(`/packs/${encodeURIComponent(pack)}/${encodeURIComponent(page)}`) : { title: NOT_FOUND_TITLES.packPage };
}
