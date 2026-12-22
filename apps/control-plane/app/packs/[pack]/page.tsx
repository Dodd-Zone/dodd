// A pack's About page (/packs/<pack>): the pack's About (components/system/PackAbout.tsx,
// the same body System > Packs shows as its inspector) in the host frame its pages
// share (0188): the trail to Packs, and About and its pages as one switch. A pack that is
// turned off or unavailable says so; an unknown pack is this segment's 404.

import { notFound } from "next/navigation";
import { PageHeading } from "@/components/ui/PageFrame";
import { PackAboutBody, PackHostBar, loadPackAbout } from "@/components/system/PackAbout";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPacks } from "@/lib/data/packs";
import { packStates } from "@/lib/pack-state";
import { NOT_FOUND_TITLES, pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function PackAboutPage({ params }: { params: Promise<{ pack: string }> }) {
  const { pack: id } = await params;
  const data = await loadPackAbout(id);
  if (data.kind === "missing") notFound();
  const host = data.kind === "pack" ? data.pack : { id: data.row.id, label: data.row.id, version: data.row.version, pages: [] };
  return (
    <div className="sys">
      <PageHeading
        title={host.label}
        sub={data.kind === "pack" ? `About${data.pack.version ? ` · ${data.pack.version}` : ""}` : data.row.state === "disabled" ? "Turned off" : "Unavailable"}
        trail={[{ href: "/packs", label: "Packs" }]}
      />
      <div className="sys-body">
        <div className="pulse-page pk-hosted">
          <PackHostBar pack={host} current="about" />
          <div className="pk-about-page">
            <PackAboutBody data={data} level={2} />
          </div>
        </div>
      </div>
    </div>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ pack: string }> }) {
  const { pack } = await params;
  // A pack that is not installed gets the missing-page title; the page itself answers 404.
  const known = listPacks().some((p) => p.id === pack) || packStates(ROOT, WORKSPACE_ROOT).some((p) => p.id === pack);
  return known ? pageMeta(`/packs/${encodeURIComponent(pack)}`) : { title: NOT_FOUND_TITLES.packPage };
}
