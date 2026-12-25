// Rounds of questions, the side of the agents: ask, reply, withdraw and read. What the owner does is in
// round-owner.ts, which no tool imports. Beside the single questions (decisions.ts), under the same lock:
//   <stateDir>/decisions/R-<id>.json         the round, and what was sent
//   <stateDir>/decisions/R-<id>.draft.json   what the owner typed and hasn't sent
// Every change is one atomic write. An older Dodd reads only Q-<id>.json there and leaves these files alone.

import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { recordActivity } from "./activity.ts";
import { isRoundOpen, isUndecided, ROUND_ID, ROUND_LIMITS, ROUND_SCHEMA, RoundInputSchema, RoundSchema, type Round, type RoundQuestion } from "./round-model.ts";
import { withStoreWrite } from "./write-lock.ts";

const MB = 1024 * 1024;
/** A larger file isn't one of ours. Agents may fill less of it, and sending more than they may, so that what they write never keeps the
 *  owner from answering, and the short marks of a reading or a withdrawal always have room. */
const MOST = { read: 8, agent: 5, send: 7 } as const;

/** `unreadable`: the system keeps the file back, so nobody knows whether it is damaged. */
export type RoundProblem = "missing" | "unreadable" | "damaged" | "newer" | "invalid" | "closed" | "full" | "refused";
export class RoundError extends Error {
  /** `refused`: which questions stopped a send, and why. */
  constructor(readonly code: RoundProblem, message: string, readonly refused: { question: string; why: "changed" | "read" | "withdrawn" | "empty"; at?: string }[] = []) {
    super(message);
    this.name = "RoundError";
  }
}

const decisionsDir = (stateDir: string) => join(stateDir, "decisions");
export const roundFile = (stateDir: string, id: string, kind: "" | ".draft" = "") => join(decisionsDir(stateDir), `${id}${kind}.json`);
export const addressOf = (id: string) => `/review/round/${id}`;

/** One file of ours. Never empty instead of unreadable: whoever writes afterwards would write over it. */
export function readStored<S extends z.ZodType>(stateDir: string, id: string, kind: "" | ".draft", schema: S): z.infer<S> {
  const name = `.dodd/decisions/${id}${kind}.json`;
  let text: string;
  try {
    const file = roundFile(stateDir, id, kind), info = lstatSync(file);
    if (!info.isFile() || info.size > MOST.read * MB) throw new RoundError("damaged", `${name} isn't a file of Dodd.`);
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof RoundError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new RoundError("missing", `There is no ${name}.`);
    throw new RoundError("unreadable", `${name} can't be read. Check who may open it.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new RoundError("damaged", `${name} is damaged: it is no JSON.`);
  }
  const version = (raw as { schema?: unknown } | null)?.schema;
  if (typeof version === "number" && version > ROUND_SCHEMA) throw new RoundError("newer", `${name} was written by a newer Dodd. Update Dodd to open it.`);
  const parsed = schema.safeParse(raw);
  if (!parsed.success || (parsed.data as { id?: unknown }).id !== id) throw new RoundError("damaged", `${name} is damaged: ${parsed.success ? "it has another id" : `the field ${parsed.error.issues[0]?.path.join(".") || "schema"} is wrong`}.`);
  return parsed.data;
}

/** A round as it is on disk; throws a RoundError that says why it can't be read. */
export function getRound(stateDir: string, id: string): Round {
  if (!ROUND_ID.test(id)) throw new RoundError("missing", "There is no round with this id.");
  return readStored(stateDir, id, "", RoundSchema);
}

/** Every round, newest first, and each file that can't be read with the reason. Throws when the folder can't be read. */
export function readRounds(stateDir: string): { rounds: Round[]; unread: { id: string; reason: string }[] } {
  let names: string[];
  try {
    names = readdirSync(decisionsDir(stateDir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { rounds: [], unread: [] };
    throw error;
  }
  const rounds: Round[] = [], unread: { id: string; reason: string }[] = [], ids = new Set<string>();
  // A draft whose round is gone names the round as well: something was asked, and it can't be shown.
  for (const name of names) {
    const id = /^(R-[0-9a-z]{6,20})(?:\.draft)?\.json$/.exec(name)?.[1];
    if (id) ids.add(id);
  }
  for (const id of ids) {
    try {
      rounds.push(getRound(stateDir, id));
    } catch (error) {
      if (!(error instanceof RoundError)) throw error;
      unread.push({ id, reason: error.message });
    }
  }
  return { rounds: rounds.sort((a, b) => b.created.localeCompare(a.created) || b.id.localeCompare(a.id)), unread };
}

/** Writes one file of ours, unless it would be larger than `most` MB: it could then not be opened, or not be answered, any more. */
export function writeStored(stateDir: string, id: string, kind: "" | ".draft", value: object, most: number = MOST.read): void {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (Buffer.byteLength(text) > most * MB) throw new RoundError("full", `This round would be larger than ${most} MB, so nothing was written. ${most === MOST.agent ? "Ask or say it in fewer words." : "Shorten your notes and answers, or send fewer at a time."}`);
  writeFileAtomic(roundFile(stateDir, id, kind), text);
}

/** Reads the round under the lock, lets `change` alter a copy and writes that once. `who`: whose limit counts. */
export function changeRound<T>(stateDir: string, id: string, change: (round: Round) => T, who: keyof typeof MOST = "read"): { round: Round; result: T } {
  return withStoreWrite(stateDir, "decision", () => {
    const round = getRound(stateDir, id), before = JSON.stringify(round);
    const result = change(round);
    if (JSON.stringify(round) !== before) writeStored(stateDir, id, "", round, MOST[who]);
    return { round, result };
  });
}

/** `agent`: the name of the program that asks, e.g. "claude-code". */
export function askRound(stateDir: string, input: unknown, agent?: string): Round {
  const parsed = RoundInputSchema.safeParse(input);
  if (!parsed.success) throw new RoundError("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const { questions, ...rest } = parsed.data;
  const round: Round = {
    schema: ROUND_SCHEMA, id: `R-${Date.now().toString(36)}${randomBytes(3).toString("hex")}`, ...rest, ...(agent ? { agent } : {}), created: new Date().toISOString(),
    questions: questions.map((q, i) => ({ id: String(i + 1), ...q })),
  };
  withStoreWrite(stateDir, "decision", () => {
    if (readRounds(stateDir).rounds.filter(isRoundOpen).length >= ROUND_LIMITS.waiting) throw new RoundError("full", `${ROUND_LIMITS.waiting} rounds already wait for the user. Withdraw one that isn't needed any more, or ask later.`);
    writeStored(stateDir, round.id, "", round, MOST.agent);
  });
  recordActivity(stateDir, { kind: "round.asked", ref: round.id, title: round.title, detail: `${questions.length}`, href: addressOf(round.id) });
  return round;
}

const questionOf = (round: Round, id: string): RoundQuestion => {
  const q = round.questions.find((x) => x.id === id);
  if (!q) throw new RoundError("invalid", `This round has no question ${id}.`);
  return q;
};

/** An answer of the agent under a question that the owner wants to discuss. It decides nothing, and opens no discussion of its own. */
export function replyInRound(stateDir: string, id: string, question: string, text: string, name: string): Round {
  const said = text.trim();
  if (!said || said.length > ROUND_LIMITS.reply) throw new RoundError("invalid", `A reply has 1 to ${ROUND_LIMITS.reply} characters.`);
  const { round } = changeRound(stateDir, id, (r) => {
    const q = questionOf(r, question);
    if (r.withdrawn || !isUndecided(q)) throw new RoundError("closed", `Question ${question} is ${q.answer ? "answered" : "withdrawn"} already, so nothing can be added.`);
    if ((q.talk?.length ?? 0) >= ROUND_LIMITS.talk) throw new RoundError("full", `Question ${question} has ${ROUND_LIMITS.talk} messages, as many as it can hold.`);
    q.talk = [...(q.talk ?? []), { by: "agent", name, text: said, at: new Date().toISOString() }];
  }, "agent");
  recordActivity(stateDir, { kind: "round.replied", ref: id, title: round.title, detail: question, href: addressOf(id) });
  return round;
}

/** Takes back one question, or all that aren't answered. What was answered stays as it is. */
export function withdrawFromRound(stateDir: string, id: string, { question, reason, by, name }: { question?: string; reason: string; by: "me" | "agent"; name?: string }): Round {
  const why = reason.trim();
  if (!why || why.length > ROUND_LIMITS.reason) throw new RoundError("invalid", `Give a reason of 1 to ${ROUND_LIMITS.reason} characters.`);
  const { round, result } = changeRound(stateDir, id, (r) => {
    const closed = { at: new Date().toISOString(), reason: why, by, ...(name ? { name } : {}) };
    if (question !== undefined) {
      const q = questionOf(r, question);
      if (q.withdrawn) return false;
      if (q.answer) throw new RoundError("closed", `Question ${question} is answered already.`);
      q.withdrawn = closed;
    } else {
      if (!isRoundOpen(r)) {
        if (r.withdrawn) return false;
        throw new RoundError("closed", "Every question of this round is answered or withdrawn already.");
      }
      for (const q of r.questions) if (isUndecided(q)) q.withdrawn = closed;
      r.withdrawn = closed;
    }
    return true;
  });
  if (result) recordActivity(stateDir, { kind: "round.withdrawn", ref: id, title: round.title, detail: question ?? "", href: addressOf(id) });
  return round;
}

/** What was sent, for the agent. That it was read is written first: from then on the owner can't change it, and sees when.
 *  When that can't be written, this throws, and nobody has read anything. */
export function readAnswers(stateDir: string, id: string, by: string): Round {
  return changeRound(stateDir, id, (r) => {
    const read = { at: new Date().toISOString(), by };
    for (const q of r.questions) {
      if (q.answer && !q.answer.read) q.answer.read = read;
      for (const said of q.talk ?? []) if (said.by === "me" && !said.read) said.read = read;
    }
  }).round;
}
