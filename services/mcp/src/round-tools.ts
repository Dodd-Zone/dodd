// Rounds of questions for agents (docs/tasks-and-mcp.md): ask, read the answers, reply, withdraw. There is no tool
// that answers: only the owner does, on the dashboard's own page. This file imports nothing of @dodd/tasks/round-owner.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { StoreBusyError } from "@dodd/tasks";
import { isRoundOpen, isUndecided, ROUND_LIMITS, RoundInputShape, stateOf, type Round } from "@dodd/tasks/round-model";
import { addressOf, askRound, readAnswers, readRounds, replyInRound, RoundError, withdrawFromRound } from "@dodd/tasks/rounds";

export interface RoundDeps {
  /** The program that is connected, e.g. "claude-code". */
  harness: string;
  runAct: <T>(fn: () => T) => T;
}

const result = (value: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }], ...(isError ? { isError } : {}) });

const waitingIn = (r: Round) => r.questions.filter(isUndecided).length;
const headOf = (r: Round) => ({ id: r.id, title: r.title, page: addressOf(r.id), asked_by: r.asked_by, created: r.created, questions: r.questions.length, waiting: waitingIn(r), done: !isRoundOpen(r) });

/** What an agent gets of a round it has read: the questions in short, and all that the owner sent. */
function answersOf(r: Round) {
  return {
    ...headOf(r), ...(r.withdrawn ? { withdrawn: r.withdrawn } : {}),
    questions: r.questions.map((q) => ({
      id: q.id, question: q.question, state: q.answer ? "answered" : stateOf(q),
      ...(q.answer ? { answer: q.answer } : {}), ...(q.talk?.length ? { talk: q.talk } : {}), ...(q.withdrawn ? { withdrawn: q.withdrawn } : {}),
    })),
  };
}

export function registerRoundTools(server: McpServer, stateDir: string, { harness, runAct }: RoundDeps): void {
  const answer = (fn: () => unknown): CallToolResult => {
    try {
      return result(runAct(fn));
    } catch (e) {
      if (e instanceof RoundError || e instanceof StoreBusyError) return result({ error: e.message, ...(e instanceof RoundError ? { code: e.code } : { code: "busy" }) }, true);
      // The system's own words name folders of this computer: the agent gets the code, the server's log the rest.
      const { code, message } = e as NodeJS.ErrnoException;
      console.error(`[dodd-mcp] a round could not be read or written: ${message}`);
      return result({ error: `Dodd couldn't read or write this round${typeof code === "string" ? ` (${code})` : ""}. Look with round_get what is there before you try again.`, code: "failed" }, true);
    }
  };

  server.registerTool(
    "round_ask",
    {
      title: "Ask the user a round of questions",
      description:
        "Send several questions that belong together as one page the user answers in the dashboard, maybe hours later and in parts. For one question use decision_ask. Each question can have options with what speaks for and against them, your recommendation and a document beside it; a plan that the whole round is about is the round's own document. Returns the round's id. Nothing wakes you when answers arrive: read them with round_get.",
      inputSchema: RoundInputShape,
    },
    (a) => answer(() => { const r = askRound(stateDir, a, harness); return { id: r.id, page: addressOf(r.id), questions: r.questions.map((q) => ({ id: q.id, question: q.question })) }; }),
  );

  server.registerTool(
    "round_get",
    {
      title: "Read the answers of a round",
      description:
        "With id: what the user has sent so far. Reading is recorded: after it the user can't change those answers, so read when you will act on them. `state: discussing` means the user wants to talk first; answer with round_reply and wait for the decision. `done: true`: nothing is left to wait for. Without id: the rounds that still wait (their answers aren't shown, and nothing counts as read).",
      inputSchema: {
        id: z.string().optional().describe("The id round_ask returned, e.g. R-mg9x1k2a7f3c."),
        asked_by_ref: z.string().optional().describe("Without id: only the rounds of this task id, job name or session id."),
        include_done: z.boolean().optional().describe("Without id: also the rounds that are done."),
      },
    },
    (a) => answer(() => {
      if (a.id !== undefined) return answersOf(readAnswers(stateDir, a.id.trim(), harness));
      const { rounds, unread } = readRounds(stateDir);
      const found = rounds.filter((r) => (a.include_done || isRoundOpen(r)) && (!a.asked_by_ref || r.asked_by.ref === a.asked_by_ref));
      return { total: found.length, rounds: found.slice(0, 50).map(headOf), ...(unread.length ? { not_read: unread } : {}) };
    }),
  );

  server.registerTool(
    "round_reply",
    {
      title: "Reply under a question of a round",
      description: "Answer the user's note on a question they want to discuss. It appears under the question. The question stays open until the user decides.",
      inputSchema: { id: z.string(), question: z.string().describe("The question's id in the round, e.g. '3'."), text: z.string().min(1).max(ROUND_LIMITS.reply).describe("Plain text.") },
    },
    (a) => answer(() => headOf(replyInRound(stateDir, a.id.trim(), a.question.trim(), a.text, harness))),
  );

  server.registerTool(
    "round_withdraw",
    {
      title: "Withdraw questions of a round",
      description: "Take back one question, or without `question` all that aren't answered, when the answer isn't needed any more. The user sees your reason. What was answered stays.",
      inputSchema: { id: z.string(), question: z.string().optional().describe("One question's id; left out: the whole round."), reason: z.string().min(1).max(ROUND_LIMITS.reason) },
    },
    (a) => answer(() => headOf(withdrawFromRound(stateDir, a.id.trim(), { question: a.question?.trim(), reason: a.reason, by: "agent", name: harness }))),
  );
}
