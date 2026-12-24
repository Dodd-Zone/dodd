import "server-only";

// Which notes Health reads (lib/data/health.ts), and for which checks: also for the startup code, which reads them ahead
// (lib/data/read-ahead.ts).

import type { ContentModel } from "@/lib/content-model-defaults";
import type { CheckId } from "@/lib/health-checks";
import { classifyItem } from "@/lib/scan";

export const KNOWN_ISSUES = "vault/learnings/known-issues/README.md";
const SESSION_LOG = /^missions\/[^/]+\/sessions\/[^/]+\/(summary|interaction-log)\.md$/;

/** The checks a file feeds, apart from the links. */
export function readersOf(file: string, model: ContentModel): CheckId[] {
  if (SESSION_LOG.test(file)) return ["session-logs"];
  if (file === KNOWN_ISSUES) return ["known-issues", "vault-sources"];
  if (/^vault\/lessons\/[^/]+\/README\.md$/.test(file)) return ["lessons", "lessons-unverified"];
  if (file.startsWith("vault/")) return file.endsWith("/README.md") ? ["vault-sources"] : [];
  if (file.startsWith("roadmaps/") || file.startsWith("tasks/")) return ["roadmaps"];
  const kind = classifyItem(file, model)?.kind;
  return kind === "mission" ? ["mission-status"] : kind === "report" ? ["reports-unread"] : kind === "inbox-item" ? ["inbox-old"] : [];
}

/** Whether Health needs the whole text of a file, besides its links. */
export const readsWhole = (file: string, model: ContentModel): boolean => classifyItem(file, model) !== null || readersOf(file, model).length > 0;
