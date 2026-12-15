// System > Jobs (/system, frame 0175; phone 0176, 0177): job health, the schedule controls, and any health
// data modules declare for it (what /pulse was; /pulse redirects here with
// ?job=). The feed that was the Activity tab (?tab=activity) is Activity >
// Feed now (/activity, Q90); the old address redirects there.

import { redirect } from "next/navigation";
import { PulseView } from "@/components/pulse/PulseView";
import { buildPulseSources } from "@/lib/data/inbound";
import { toHealthSources } from "@/lib/data/health-sources";
import { systemTabRedirect } from "@/lib/legacy-system-tabs";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

// Module health sources (page: pulse) under the job table; a source a pack page
// lists is on that page instead (lib/data/packs.ts).
const healthSources = () => toHealthSources(buildPulseSources);

export default async function SystemPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const moved = systemTabRedirect(sp);
  if (moved) redirect(moved);
  return (
    <div className="sys">
      <div className="sys-body">
        <PulseView health={await healthSources()} />
      </div>
    </div>
  );
}

export const metadata = pageMeta("/system");
