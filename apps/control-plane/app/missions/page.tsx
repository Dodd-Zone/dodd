// Missions (/missions): a register of every mission, initiative and investigation, with
// the R4 inspector beside it (?mission=<slug>, the first row by default at 1241px and up). The map was dropped in v0.53 (Q92); an old
// ?view=map link shows the register. The data is read here on the server
// (lib/data/missions.ts); the filter and the status switch live in the client component.

import { MissionsView } from "@/components/missions/MissionsView";
import { loadNeedsYou } from "@/lib/data/needs-you";
import { buildMissions } from "@/lib/data/missions";
import { getItems } from "@/lib/data/server";
import { taskStore } from "@/lib/data/tasks";
import { localDate } from "@dodd/tasks/derive";
import { loadMissionCheckpoints } from "@/lib/data/mission-checkpoints";
import { inspectMission, withCheckpoints } from "@/lib/mission-checkpoints";
import { pageMeta, type TitleQuery } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function MissionsPage() {
  const [ny, items] = await Promise.all([loadNeedsYou(), getItems().then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }))]);
  if (!items.ok) {
    return (
      <div className="missions">
        <h1>Missions</h1>
        <p className="a-banner" data-severity="critical" role="alert">
          Could not read the missions: {items.e instanceof Error ? items.e.message : String(items.e)}
        </p>
      </div>
    );
  }
  const tasks = ny.tasks.status === "fulfilled" ? ny.tasks.value : null;
  // A broken task store already shows as tasksUnreadable; the register then has no project links.
  let projects: { key: string; link?: string }[] = [];
  try {
    projects = taskStore().settings().projects;
  } catch {
    /* fall through with none */
  }
  const investigations = ny.investigations.status === "fulfilled" ? ny.investigations.value : [];
  const { bySlug, unreadable } = loadMissionCheckpoints();
  const data = withCheckpoints(buildMissions(items.v, tasks ?? [], ny.attention, projects, investigations), bySlug);
  // Every mission's and initiative's inspector, so a row (or the first-row default) opens without a server
  // round trip; ?mission=<slug> is read on the client by the register (RegisterSplit).
  const inspects = Object.fromEntries([...data.missions, ...data.initiatives].map((c) => [c.slug, inspectMission(c.slug, data, bySlug, unreadable)]));
  return <MissionsView data={data} tasksUnreadable={tasks === null} inspects={inspects} unreadableRoadmaps={unreadable} today={localDate()} />;
}

export async function generateMetadata({ searchParams }: { searchParams: Promise<TitleQuery> }) {
  return pageMeta("/missions", await searchParams);
}
