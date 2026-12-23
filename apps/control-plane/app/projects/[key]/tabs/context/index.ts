import { WORKSPACE_ROOT } from "@/lib/config";
import { pageLoader } from "@/lib/pages/page-view";
import { projectTab } from "@/lib/pages/project-tab";
import { loadProjectInspector, type InspectorData } from "@/lib/project-context-inspector";
import { ContextTab } from "./ContextTab";

export interface ContextView { data: InspectorData; query: string; wholeWord: boolean }

/** The address: `q`, `word=1`, and for the open source `item`, `view=raw`, `offset` and `all=1`. */
const load = pageLoader("The context", {} as ContextView, (key: string, address: string) => {
  const at = new URLSearchParams(address);
  const query = at.get("q") ?? "", wholeWord = at.get("word") === "1";
  const data = loadProjectInspector(WORKSPACE_ROOT, {
    project: key, query, wholeWord, sourceId: at.get("item") ?? undefined, view: at.get("view") === "raw" ? "raw" : "formatted", offset: Number(at.get("offset") ?? 0), all: at.get("all") === "1",
  });
  if (data.error) throw new Error(data.error);
  return { data, query, wholeWord };
});

export const context = projectTab<ContextView>({ id: "context", name: "Context", load, Content: ContextTab });
