"use client";

// The Roadmaps list (frame 0061): which plans exist, and how far along each one is. A row opens the roadmap.
// Pinned by scripts/roadmap-list.selftest.ts and e2e/specs/28-roadmaps-list.spec.mjs.

import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, RoadmapRow, ROW_LAYOUTS, timeWords } from "@dodd/ui";
import { ListPage } from "@/components/page/ListPage";
import type { Loading } from "@/components/page/use-page-view";
import { NONE } from "@/lib/filter-params";
import { choose, pick, search, type ListFields } from "@/lib/pages/list-spec";
import type { ListedRoadmap } from "@/lib/pages/roadmaps";

type View = { rows: ListedRoadmap[] };

const STATUS: Record<string, string> = { active: "Active", draft: "Draft", complete: "Complete" };
/** While no roadmap has a project there is no column for it, and nothing for the status to stand beside on a phone. */
const WITHOUT_KEYS = { ...ROW_LAYOUTS.roadmap, key: undefined, statusFirst: false };

const projects = (view?: View) => [...new Set(view?.rows.flatMap((r) => r.project ?? []))].sort();

/** `project`: the list of one project, for the project's own page. There its rows say that they lead to another one: the arrow. `above`: a line between the toolbar and the rows. */
export function RoadmapsList({ view, project, above }: { view?: Loading<View>; project?: string; above?: ReactNode }) {
  const fields = (read?: View) => {
    const keys = projects(read);
    const all: ListFields<ListedRoadmap> = { q: search("Search roadmaps", (r) => [r.title, r.slug, r.project, r.kind, r.summary, ...r.streams.map((s) => s.title)]) };
    if (read || project) all.project = { ...choose("Project", [...keys, NONE], (r) => r.project ?? NONE, "No project"), kind: keys.length || project ? "filter" : "link" };
    all.status = pick("Status", STATUS, (r) => r.status, "active");
    return all;
  };
  return (
    <ListPage
      view={view}
      noun={["roadmap", "roadmaps"]}
      layout={(read) => (projects(read).length ? "roadmap" : WITHOUT_KEYS)}
      fields={fields}
      fixed={project ? { project } : undefined}
      events="/api/roadmaps/events"
      ready={() => above}
      skeleton={{ rows: 4 }}
      row={({ counts, ...r }, clock) => (
        <RoadmapRow
          key={r.slug} as={Link} {...clock} href={`/roadmaps/${encodeURIComponent(r.slug)}`} recordKey={r.project} title={r.title}
          progress={{ total: counts.total, done: counts.done, running: counts.doing, waiting: counts.waiting, blocked: counts.blocked }}
          // One that stands still shows the day something last moved, not the day a file of it was last touched.
          streams={r.streamCount} lastActivity={r.stalledSince ?? r.mtime} status={STATUS[r.status] ?? r.status} actions={project ? <Icon name="chevron-right" /> : undefined}
          // Steps whose status disagrees with their task (not "late", as in the frame: no date is compared), and since when nothing has changed.
          warning={[
            r.driftCount ? `Drifting: ${r.driftCount} ${r.driftCount === 1 ? "step" : "steps"}` : "",
            r.stalledSince ? `No change since ${timeWords({ value: r.stalledSince, ...clock, format: "date" })?.text}` : "",
          ].filter(Boolean).join(" · ")}
        />
      )}
    />
  );
}
