// System > Jobs (/system, frame 0175; phone 0176, 0177): job health, the schedule controls, and any health
// data modules declare for it (what /pulse was; /pulse redirects here with
// ?job=). The feed that was the Activity tab (?tab=activity) is Activity >
// Feed now (/activity, Q90); the old address redirects there. ?tab=versions is Versions and updates (components/versions/).

import { redirect } from "next/navigation";
import { PulseView } from "@/components/pulse/PulseView";
import { VersionsView } from "@/components/versions/VersionsView";
import { buildPulseSources } from "@/lib/data/inbound";
import { toHealthSources } from "@/lib/data/health-sources";
import { systemTabRedirect } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

// Module health sources (page: pulse) under the job table; a source a pack page
// lists is on that page instead (lib/data/packs.ts).
const healthSources = () => toHealthSources(buildPulseSources);

export default async function SystemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const moved = systemTabRedirect(sp);
  if (moved) redirect(moved);
  if (sp.tab === "versions") return <VersionsView />;
  return (
    <div className="sys">
      <div className="sys-body">
        <PulseView health={await healthSources()} />
      </div>
    </div>
  );
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return pageMeta("/system", await searchParams);
}
