"use client";

import { RoadmapsList } from "@/components/roadmaps/RoadmapsList";
import type { PageView } from "@/lib/pages/page-view";
import type { TabProject } from "@/lib/pages/project-tab";
import type { ListedRoadmap } from "@/lib/pages/roadmaps";

export const RoadmapsTab = ({ project, view }: { project: TabProject; view: Promise<PageView<{ rows: ListedRoadmap[] }>> }) => <RoadmapsList view={view} project={project.key} />;
