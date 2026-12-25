// What was said and done in a session, as the entries of @dodd/ui's Transcript: from the timeline of the readers (scripts/claude-sessions.cjs,
// scripts/codex-sessions.cjs with --tree). On the server a `time` is the moment and an `href` the address of a session; `drawnEntries` words
// both for the page. Pure, for the server and the browser. Pinned by scripts/session-page.selftest.ts.

import type { StatusKind, TranscriptEntry } from "@dodd/ui";
import { dateInZone, shortDay, stampInZone } from "@/lib/zone-time";
import type { SessionMessage, SessionReplyPart, SessionToolCall } from "@/lib/types";
import { lengthWords } from "./session-fields";
import { counted } from "./words";

/** An agent that the session started. */
export interface Subagent {
  /** "<where>:<id>" */
  id: string;
  title: string;
  startedAt: string | null;
  status: StatusKind;
}
/** Who wrote what the agent was asked: "me" is the owner. */
export type Asker = "me" | "job" | "agent" | "parent";

/** As in scripts/sessions-shared.cjs: the name of a thread or a schedule may hold a bracket. */
const T3_NOTE = /^\s*\[T3 Code: ((?:(?:the agent in T3 thread|scheduled task) ".*?" sent this )?[^\]]*)\]\s*/;
const ASKER = { job: "Job", agent: "Another agent", parent: "Main agent" };

/** What T3 Code notes at the head of a message that nobody typed says who wrote it. An agent's session begins with an agent's words; what comes later without the note was typed. */
function asked(text: string, asker: Asker, first: boolean): { name?: string; text: string } {
  const note = T3_NOTE.exec(text);
  if (note) return { name: note[1]!.startsWith("scheduled") ? "Schedule" : ASKER.agent, text: text.slice(note[0].length) };
  return { name: asker === "me" || (asker !== "parent" && !first) ? undefined : ASKER[asker], text };
}

/** "mcp__<server>__<tool>": the tool says enough here. */
const toolName = (name: string) => name.split("__").at(-1)!;
/** What the tools of Claude Code and Codex do. A name that is not here is said as it is. */
const FILES: Record<string, string> = { Read: "read", Edit: "changed", MultiEdit: "changed", Write: "changed", NotebookEdit: "changed" };
const DOES: Record<string, string> = { Bash: "ran", PowerShell: "ran", exec_command: "ran", shell: "ran", shell_command: "ran", Grep: "searched", Glob: "searched", apply_patch: "changed files" };
/** "Ran 5 tools: read 2 files, ran 2 commands, searched". It ends in a word, because "1 failed" stands after it. It says only what was done: no call
 *  that was refused, and of those that failed only commands, which have run. A number stands there only where every call is listed: what is not
 *  listed did not fail. One call says itself what it was, and where each was refused nothing ran. */
function whatTools(calls: Record<string, number>, list: readonly SessionToolCall[]): string | undefined {
  const all = Object.values(calls).reduce((n, more) => n + more, 0);
  if (all < 2) return undefined;
  if (list.length === all && list.every((c) => c.blocked)) return `Tried ${all} tools`;
  const did = new Map<string, { count: number; files?: Set<string> }>();
  for (const [name, count] of Object.entries(calls)) {
    const what = Object.hasOwn(FILES, name) ? `${FILES[name]} files` : Object.hasOwn(DOES, name) ? DOES[name]! : `used ${toolName(name)}`;
    const listed = list.filter((c) => c.name === name);
    const done = listed.filter((c) => !c.blocked && (!c.error || what === "ran"));
    if (!done.length && listed.length === count) continue;
    const one = did.get(what) ?? { count: 0, ...(Object.hasOwn(FILES, name) ? { files: new Set<string>() } : undefined) };
    one.count += done.length;
    for (const { input } of done) one.files?.add(input);
    did.set(what, one);
  }
  const known = list.length === all;
  const said = [...did].map(([what, { count, files }]) =>
    files ? (known && !files.has("") ? what.replace("files", counted(files.size, "file")) : what)
      : what === "ran" ? `ran ${known ? counted(count, "command") : "commands"}`
      : what === "changed files" || !known || count === 1 ? what : `${what} ${count} times`);
  return `Ran ${all} tools${said.length ? `: ${said.join(", ")}` : ""}`;
}

const toolCalls = ({ calls, list = [] }: Extract<SessionReplyPart, { type: "tools" }>): TranscriptEntry => ({
  kind: "tools",
  label: whatTools(calls, list),
  calls: list.map((c) => ({ name: toolName(c.name), input: c.input, state: c.blocked ? "refused" : c.error ? "failed" : "done", result: c.result })),
  omitted: Object.values(calls).reduce((n, more) => n + more, 0) - list.length,
});

function eventOf(m: Extract<SessionMessage, { role: "event" }>): { text: string; status: StatusKind } {
  if (m.kind === "interrupted") return { text: "The agent was stopped", status: "skipped" };
  const what = m.summary || (m.taskType ?? "notice").replace(/-/g, " ");
  if (m.kind === "notice") return { text: what, status: "todo" };
  const facts = [m.toolUses ? counted(m.toolUses, "tool call") : "", m.durationMs ? lengthWords(m.durationMs) : ""];
  return { text: [what, ...facts].filter(Boolean).join(" · "), status: !m.status || /^(completed|success|done)$/i.test(m.status) ? "done" : "failed" };
}

/** So many entries of the beginning and of the end are drawn. The reader leaves out the middle of a session with many questions, but one question can have thousands of steps. */
const HEAD = 200;
const TAIL = 800;
function withoutMiddle(all: TranscriptEntry[]): TranscriptEntry[] {
  if (all.length <= HEAD + TAIL) return all;
  const gap = all.findIndex((e) => e.kind === "gap");
  const from = gap < 0 ? HEAD : Math.min(HEAD, gap);
  const to = Math.max(all.length - TAIL, gap + 1);
  const count = all.slice(from, to).reduce((n, e) => n + (e.kind === "gap" ? e.count : e.kind === "message" ? 1 : 0), 0);
  return [...all.slice(0, from), { id: "gap", kind: "gap", count }, ...all.slice(to)];
}

export function entriesOf(messages: readonly SessionMessage[], subagents: readonly Subagent[], asker: Asker): TranscriptEntry[] {
  let first = true;
  const out = withoutMiddle(messages.flatMap((m, no): TranscriptEntry[] => {
    if (m.role === "gap") return [{ id: "gap", kind: "gap", count: m.omitted }];
    // The reader leaves out the middle of a long session, so a place in it is no name for an entry.
    const id = m.timestamp ?? `no time ${no}`;
    if (m.role === "event") return [{ id, kind: "event", time: m.timestamp, ...eventOf(m) }];
    if (m.role === "compact") return [{ id, kind: "event", time: m.timestamp, text: "What was said before was summed up for the agent", status: "todo" }];
    if (m.role === "user") {
      const said = asked(m.text, asker, first);
      first = false;
      return [{ id, kind: "message", from: "me", time: m.timestamp, ...said, cut: m.truncated }];
    }
    return m.parts.map((p, i) => (p.type === "tools"
      ? { id: `${id} ${i}`, ...toolCalls(p) }
      : { id: `${id} ${i}`, kind: "message", from: "agent", time: p.timestamp ?? m.timestamp, text: p.text, cut: p.truncated }));
  }));
  // Each subagent stands where it was started: before the first thing that was said later.
  for (const s of subagents) {
    const at = s.startedAt && out.findIndex((e) => "time" in e && Boolean(e.time) && e.time! > s.startedAt!);
    out.splice(typeof at === "number" && at >= 0 ? at : out.length, 0, { id: s.id, kind: "event", text: `Subagent: ${s.title}`, href: s.id, status: s.status });
  }
  return out;
}

/** With the times in words ("14:05", and the day where another one begins) and addresses that keep the page's filters. */
export function drawnEntries(entries: readonly TranscriptEntry[], { timeZone, now, href }: { timeZone: string; now: string; href: (session: string) => string }): TranscriptEntry[] {
  let day = "";
  return entries.map((e) => {
    if (!("time" in e) && !("href" in e)) return e;
    const drawn = { ...e };
    if ("href" in drawn && drawn.href) drawn.href = href(drawn.href);
    const stamp = "time" in drawn && drawn.time ? stampInZone(drawn.time, timeZone) : "";
    if ("time" in drawn) drawn.time = stamp.slice(11);
    if (!stamp) return drawn;
    if (day && day !== stamp.slice(0, 10) && "time" in drawn) drawn.time = `${shortDay(stamp.slice(0, 10), dateInZone(now, timeZone))}, ${stamp.slice(11)}`;
    day = stamp.slice(0, 10);
    return drawn;
  });
}

/** What the list was searched for, as this session can be searched for it: the list finds words wherever they stand, the transcript finds them only together. */
export function wordsIn(entries: readonly TranscriptEntry[], sought: string): string {
  const said = entries.flatMap((e) => ("text" in e && e.text ? [e.text.toLowerCase()] : []));
  const has = (words: string) => said.some((text) => text.includes(words.toLowerCase()));
  return has(sought) ? sought : sought.split(/\s+/).sort((a, b) => b.length - a.length).find(has) ?? sought;
}
