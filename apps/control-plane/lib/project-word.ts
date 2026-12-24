// The project that an address of 0.65.0 means by its ?project=, a word that those pages took in any form: a key in any case, a name or a
// former key. For the routes that stand in for them (app/library/project-context/route.ts, app/review/updates/route.ts).

import { createProjectContextService, ProjectContextError } from "@dodd/project-context";
import { WORKSPACE_ROOT } from "@/lib/config";

/** The key of the project, or the word itself where no project, or more than one, goes by it. */
export function projectKeyOf(asked: string): string {
  try {
    return createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).resolve(asked).key;
  } catch (err) {
    const code = err instanceof ProjectContextError ? err.code : null;
    // Where the lookup itself failed, the word may well be a key.
    return code !== "project_unknown" && code !== "project_ambiguous" && /^[a-z][a-z0-9]{1,9}$/i.test(asked) ? asked.toUpperCase() : asked;
  }
}
