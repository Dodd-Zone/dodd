import { projectTab } from "@/lib/pages/project-tab";
import { ContextTab } from "./ContextTab";
import { loadContext, type ContextView } from "./load";

export const context = projectTab<ContextView>({ id: "context", name: "Context", load: loadContext, Content: ContextTab });
