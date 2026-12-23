import { projectTab } from "@/lib/pages/project-tab";
import { loadOverview, type Overview } from "./load";
import { OverviewTab } from "./OverviewTab";

export const overview = projectTab<Overview>({ id: "overview", name: "Overview", load: loadOverview, Content: OverviewTab });
