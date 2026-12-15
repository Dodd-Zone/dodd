// A pack page (/packs/<pack>/<page>): one a pack's module declares in
// contributes.pages, in the host frame (0188, 0181): Back to Packs, the pack, and
// About and its pages as one switch. It shows the module sources it lists, drawn as
// on System, or the snapshot the pack wrote. A pack that is turned off or
// unavailable says so in the same frame; an unknown pack or page is this segment's 404.

import { notFound } from "next/navigation";
import { HealthSources } from "@/components/pulse/PulseView";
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

export default async function PackPage({ params }: { params: Promise<{ pack: string; page: string }> }) {
  const { pack: packId, page: pageId } = await params;
  const pack = listPacks().find((p) => p.id === packId);
  if (!pack) {
    const row = packStates(ROOT, WORKSPACE_ROOT).find((p) => p.id === packId);
    if (!row) notFound();
    return (
      <div className="sys">
        <PageHeading title={row.id} sub={row.state === "disabled" ? "Turned off" : "Unavailable"} back={{ href: "/packs", label: "Packs" }} />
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
      <PageHeading title={pack.label} sub={`${page.label}${page.description ? ` · ${page.description}` : ""}`} back={{ href: "/packs", label: "Packs" }} />
      <div className="sys-body">
        <div className="pulse-page pk-hosted">
          <PackHostBar pack={pack} current={page.id} />
          <div className="pk-content">
            {snapshot ? (
              snapshot.status === "ready"
                ? <iframe title={page.label} sandbox="" referrerPolicy="no-referrer" srcDoc={snapshotDocument(snapshot.data.html)} style={{ width: "100%", height: "70vh", border: 0 }} />
                : snapshot.status === "error"
                  ? <ErrorBlock title={`${page.label} could not be read`} source={pack.label}>{snapshot.message}</ErrorBlock>
                  : <EmptyBlock title="This package has not produced a snapshot yet">The page fills in when the package writes one.</EmptyBlock>
            ) : health.length ? <HealthSources health={health} /> : <EmptyBlock title="No source of this page is installed">None of this page&apos;s sources ({page.sources.join(", ")}) are declared by an installed module.</EmptyBlock>}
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
