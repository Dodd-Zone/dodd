// feedback_report: an agent writes down what is wrong or missing in Dodd (docs/tasks-and-mcp.md). It can
// only add one: no picture, no state, no reading. The report waits for the owner and is sent nowhere.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { isSessionId } from "@dodd/core-lib/presence";
import { StoreBusyError } from "@dodd/tasks";
import { addFeedback, FEEDBACK_KINDS, FEEDBACK_LIMITS, FeedbackError, parseNewFeedback } from "@dodd/tasks/feedback";

/** The `<where>` of a session's address on the dashboard. */
const WHERE: Record<string, string> = { "claude-code": "claude", codex: "codex", antigravity: "antigravity" };

export interface FeedbackDeps {
  harness: string;
  actor: string;
  allowEnvSessionId: boolean;
}

const result = (value: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], ...(isError ? { isError } : {}) });

export function registerFeedbackTools(server: McpServer, stateDir: string, deps: FeedbackDeps) {
  server.registerTool(
    "feedback_report",
    {
      title: "Report a problem with Dodd",
      description:
        "Write down something wrong or missing in Dodd itself (not in the user's project). The report waits until the user keeps or rejects it; nothing is sent anywhere. Leave out secrets and personal data. Not for: something already reported, work to do (that is a task), something learned (that is a lesson).",
      inputSchema: {
        kind: z.enum(FEEDBACK_KINDS),
        happened: z.string().min(1).max(FEEDBACK_LIMITS.text).describe("What happened. The first line with text is the title."),
        expected: z.string().max(FEEDBACK_LIMITS.text).optional().describe("What you expected."),
        page: z.string().max(FEEDBACK_LIMITS.page).optional().describe("The dashboard page's name, e.g. Tasks."),
        record: z.string().max(FEEDBACK_LIMITS.record).optional().describe("A dashboard address, e.g. /tasks?task=T-0001."),
        details: z.string().max(FEEDBACK_LIMITS.details).optional().describe("Technical details: versions, errors."),
        session_id: z.string().optional().describe("This session's id (CLAUDE_CODE_SESSION_ID)."),
      },
    },
    (a) => {
      try {
        const id = a.session_id?.trim() || (deps.allowEnvSessionId ? process.env.CLAUDE_CODE_SESSION_ID : undefined);
        const where = WHERE[deps.harness];
        const session = where && id && isSessionId(id) ? `${where}:${id}` : null;
        const report = addFeedback(stateDir, parseNewFeedback(a), { who: "agent", label: deps.actor, session });
        return result({ id: report.id, state: report.state });
      } catch (e) {
        if (e instanceof FeedbackError || e instanceof StoreBusyError) return result({ error: e.message }, true);
        throw e;
      }
    },
  );
}
