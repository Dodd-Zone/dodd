// Session facts: what a session did, extracted mechanically from its transcript (no
// LLM, nothing to remember), one JSON line per extraction in
// <workspace>/.dodd/sessions/<session>/facts.jsonl. Local machine state: never
// committed. The hooks write it (Claude Code PreCompact, Stop and SessionEnd;
// Antigravity after model calls, throttled; Codex PreCompact/PostCompact and Stop);
// the lesson intake, `lessons.mjs facts` and dodd:improve read it.
//
// A record covers the transcript bytes read since the previous record of that session
// (the offset is kept in facts.offset.json beside it), so records add up:
//   { v: 1, at, session, harness, event, from, to,
//     tools: { <name>: n }, skills: { <name>: n }, agents: { <type>: n },
//     errors: [{ tool, sig, n }], denied: [{ tool, sig, n }], retries: [{ tool, n }],
//     compactions: [{ trigger, preTokens }], lessons: [<lesson id fired>] }
// `sig` is the line that says why it failed, else the first one (failure-line.mjs), with
// secrets redacted and digits, hex ids and paths collapsed (at most 140 characters), so the
// same failure in two sessions has the same signature. Records from before 2026-12-28 hold
// first lines only; they stay as they are and are counted under their old names.
//
// Plain ESM, no heavy imports (the hooks load it). Fails open: every public function
// catches and returns null / [] rather than throw into a hook.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { stateDirOf } from "./names.mjs";
import { failureLine, isNoFailure, readNotFailures } from "./failure-line.mjs";
import { redactSecrets } from "./secrets.mjs";
import { writeFileAtomic } from "../../core-lib/src/fs-atomic.mjs";

export const FACTS_VERSION = 1;
/** Read at most this much transcript per extraction (the tail of a larger gap is kept). */
export const FACTS_READ_MAX = 8 * 1024 * 1024;
const SIG_MAX = 140;
const LIST_MAX = 20;

/** Of a longer line only the start is redacted and collapsed: a hook has no time for a megabyte. */
const LINE_MAX = 4000;
/** So much of the text before an error line is redacted with it: "password:" can stand on the line above its value. */
const BEFORE_MAX = 1000;

/** The opening tag of a secret's value: <password>, <ns:password type="x">. The second one is not masked by redactSecrets. */
const SECRET_TAG_NAME = String.raw`(?:token|secret|passw|passphrase|passcode|pwd|credential|(?:api|access|private)[_-]?key)[\w.-]{0,40}`;
const SECRET_TAG = new RegExp(String.raw`<[\w:.-]{0,40}${SECRET_TAG_NAME}(?:\s[^<>]{0,200})?>`, "i");
const TAG_VALUE = new RegExp(String.raw`(<(?:[\w.-]{1,40}:[\w.-]{0,40}${SECRET_TAG_NAME}(?:\s[^<>]{0,200})?|[\w.-]{0,40}${SECRET_TAG_NAME}\s[^<>=]{0,60}=[^<>]{0,200})>)\s{0,20}(?:<!\[CDATA\[[^\]\n]{0,1000}|[^<\s][^<\n]{0,1000})`, "gi");
const mask = (text) => redactSecrets(text.includes("<") ? text.replace(TAG_VALUE, "$1[redacted]") : text);

/** The start of a long line. It ends at a blank, so that no half of a secret, which nothing recognizes, is left at the cut. */
function lineHead(line) {
  if (line.length <= LINE_MAX) return line;
  const cut = line.slice(0, LINE_MAX);
  const blank = cut.search(/\s\S*$/);
  const word = blank > 0 ? blank : cut.search(/[^\w-][\w-]*$/);
  const head = word > 0 ? cut.slice(0, word) : cut;
  // A value between tags is masked only with its closing tag: without that one, the value goes too.
  const open = head.lastIndexOf("</") + 1;
  const tag = SECRET_TAG.exec(head.slice(open));
  return tag ? head.slice(0, open + tag.index + tag[0].length) : head;
}

const UUID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;

const COLOUR = /\x1b\[[0-9;?]{0,20}[A-Za-z]/g;

const collapse = (line) => line
  .replace(/(?:[A-Za-z]:)?[\\/][^\s"'`]+/g, "<path>")
  .replace(/\b[0-9a-f]{7,}\b/gi, "<id>")
  .replace(/\d+/g, "N")
  .replace(/\s+/g, " ")
  .slice(0, SIG_MAX);

/** The first line, and the second one behind a heading. */
function firstLine(text) {
  const lines = [];
  let coloured = false;
  for (const m of text.matchAll(/\S[^\n]*/g)) {
    const head = lineHead(m[0]).trim();
    const line = head.replace(COLOUR, "").trim();
    if (line && lines.push(line) === 2) break;
    coloured ||= line !== head; // also a colour code alone on its line, before the heading or below it
  }
  // A shell failure starts with "Exit code N", a Codex script failure with "Script error:":
  // the line after such a heading says what failed. One in colours counts only as a single word, "Error:": below a sentence can stand a value.
  const heading = /^exit code \d+$/i.test(lines[0] ?? "") || (coloured ? /^\S+:$/ : /:$/).test(lines[0] ?? "");
  return collapse(mask(heading && lines[1] && !asksSecret(lines[0]) ? `${lines[0].replace(/:$/, "")}: ${lines[1]}` : lines[0] ?? ""));
}

/** The line at { start, end }, behind the exit code when the text begins with one. */
function errorLine(text, { start, end }) {
  const from = Math.max(0, start - BEFORE_MAX);
  const masked = mask(`${text.slice(from, start)}${lineHead(text.slice(start, end))}`);
  const line = masked.slice(Math.max(masked.lastIndexOf("\n"), masked.lastIndexOf("\r")) + 1);
  const heading = /^\s*(exit code \d+|script error:)[ \t]*\r?\n/i.exec(text.slice(0, 200));
  const plain = line.replace(UUID, "<id>").replace(/\x1b\[[0-9;?]{0,20}[A-Za-z]/g, "").replace(/^(?:\s|\|(?=\s))+/, "").trimEnd();
  return collapse(heading && heading[0].length <= start ? `${heading[1].replace(/:$/, "")}: ${plain}` : plain);
}

const TOOL_ERROR = /<\/?tool_use_error>/g;
// A refusal of a tool itself says why in its first line; below it can stand the text of a file.
const isToolRefusal = (text) => /^\s*<tool_use_error>/.test(text.slice(0, 200));

/** The error line of a failure's text, or null: failureLine(), but none for a tool's refusal. */
const reasonIn = (text) => isToolRefusal(text) ? null : failureLine(text);
// The name ends its line, or a sign that a value follows does: "password:", "Password?", "token >", "secret: {", "password: >- # old".
const ASKS_SECRET = /(?:token|secret|pass(?:word|wd|phrase|code)?s?\b|pwd|\b(?:pin|otp|auth|bearer)\b|(?:api|access|private|signing|encryption)[ _-]?key|authorization|cookie|credential|recovery phrase)(?:[^\n]{0,120}[:=?>|→\\[{(]|[^\n]{0,120}[:=][ \t]{0,5}[|>][+-]?[ \t]{1,5}#[^\n]{0,80}|["'`*]{0,3})[\s"'`*]{0,5}$/i;
// The title of a failed test in vitest and jest, and "all 12 checks pass": they end in such a word and ask for nothing. A title
// counts only as a sentence of three words or more: "● login › Password" and "› Enter your password" can be a prompt.
const ASKS_NOTHING = /^\s*(?:(?:FAIL\s{1,4}\S{1,200}\.[cm]?[jt]sx? > (?:[^\n]{1,200} > )?|● [^\n]{1,200} › )(?!(?:please|enter|type|paste|give|set|choose|repeat|confirm|your|the|new|old|current)\b)\w[\w'-]*(?: [\w'"`()-]+){2,}|(?:all )?\d{1,9}(?: tests?| checks?)? pass|(?:all )?(?:the )?(?:tests|checks) pass)$/i;
/** Whether a heading names a secret, so that the line below it can be the value. A long path in it must not hide the name. */
const asksSecret = (heading) => ASKS_SECRET.test(heading) || ASKS_SECRET.test(heading.replace(/[\\/][^\s"'`]+/g, "/:"));
/** What can stand between "password:" and its value: a remark in brackets, a line under a heading, an opening bracket. */
const BETWEEN = /(?:^|[\r\n])[ \t]*(?:\([^()\r\n]{0,60}\)|[-=_*~]{3,80}|[{[(])$/;
/** Whether the line at `start` stands right below "password:": it may be the value, whatever it looks like. */
function belowSecretName(text, start) {
  let before = text.slice(Math.max(0, start - BEFORE_MAX), start).normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\x1b\[[0-9;?]{0,20}[A-Za-z]/g, "").trimEnd();
  for (let i = 0; i < 2; i++) before = before.replace(BETWEEN, "").trimEnd();
  const above = before.slice(Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r")) + 1);
  return ASKS_SECRET.test(above) && !ASKS_NOTHING.test(above);
}
/**
 * A first line of one word, such as "Error:": the message stands below it, and firstLine() takes both. A sentence that ends in a
 * colon says itself what failed, and the line below it can be a value ("Error: Incorrect API key provided:"): it stays alone.
 */
const isHeading = (text, { start, end }) => start <= BEFORE_MAX && !/\S/.test(text.slice(0, start).replace(COLOUR, "")) && /^[^\p{L}\p{N}]{0,10}[\p{L}\p{N}_.]{1,80}\s{0,5}:\s*$/u.test(text.slice(start, Math.min(end, start + 200)).replace(COLOUR, ""));
const nameOf = (text, line) => line && !isHeading(text, line) && !belowSecretName(text, line.start) ? errorLine(text, line) : firstLine(text.replace(TOOL_ERROR, ""));

/**
 * A failure's signature: the last line that says why it failed, else the first non-empty line; redacted, with
 * variable parts collapsed.
 */
export function signature(text) {
  const all = String(text ?? "");
  return nameOf(all, reasonIn(all));
}

const DENIED_RE = /permission (?:for this action |to use \S+ )?(?:was|has been) denied|doesn't want to proceed|user (?:rejected|denied)|denied by the claude code|permission check failed|denied by (?:a |the )?(?:pre-tool |PreToolUse )?hook/i;

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c === "string" ? c : c?.text ?? "")).join("\n");
  return "";
}

function bump(map, key) {
  if (!key) return;
  map[key] = (map[key] ?? 0) + 1;
}

function pushSig(list, tool, sig) {
  const hit = list.find((x) => x.tool === tool && x.sig === sig);
  if (hit) hit.n++;
  else if (list.length < LIST_MAX) list.push({ tool, sig, n: 1 });
}

/**
 * Facts from transcript JSONL text. Pure: no file access. Reads three shapes, line by line:
 *   - Claude Code: `message.content[]` with `tool_use` / `tool_result` (is_error), and
 *     `system` / `compact_boundary` lines;
 *   - Antigravity (`.system_generated/logs/transcript.jsonl`): steps with `step_index`,
 *     `tool_calls: [{ name, args }]` on model steps and an `error` string on a failed step
 *     (attributed to the tool call before it);
 *   - Codex rollouts: `response_item` payloads (function_call, custom_tool_call and their
 *     outputs; a failure is "Script failed" or a non-zero exit code) and `compacted` records.
 * Other shapes give no facts rather than wrong ones. `notFailures`: answers that are no
 * failure (`lessons.notFailures` in dodd.config.yaml).
 */
export function extractFacts(text, { notFailures = [] } = {}) {
  const out = { tools: {}, skills: {}, agents: {}, errors: [], denied: [], retries: [], compactions: [] };
  const toolById = new Map();
  let lastKey = null;
  let lastTool = null;
  const onCall = (name, input) => {
    bump(out.tools, name);
    if (name === "Skill") bump(out.skills, String(input?.skill ?? ""));
    if (name === "Agent" || name === "Task") bump(out.agents, String(input?.subagent_type ?? "general-purpose"));
    // A retry: the same tool with the same input as the call before it.
    let key = null;
    try {
      key = `${name}:${crypto.createHash("sha1").update(JSON.stringify(input ?? {})).digest("hex")}`;
    } catch {
      key = null;
    }
    if (key && key === lastKey) {
      const r = out.retries.find((x) => x.tool === name);
      if (r) r.n++;
      else if (out.retries.length < LIST_MAX) out.retries.push({ tool: name, n: 1 });
    }
    lastKey = key;
    lastTool = name;
  };
  const onFailure = (tool, body) => {
    // A denial says it in its first line.
    if (DENIED_RE.test(body)) return pushSig(out.denied, tool, nameOf(body, null));
    const line = reasonIn(body);
    if (notFailures.length && isNoFailure(body, line, notFailures)) return;
    pushSig(out.errors, tool, nameOf(body, line));
  };
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue; // a partial first line after an offset, or not JSON
    }
    if (e?.type === "system" && e.subtype === "compact_boundary") {
      out.compactions.push({ trigger: e.compactMetadata?.trigger ?? null, preTokens: e.compactMetadata?.preTokens ?? null });
      continue;
    }
    // Antigravity steps.
    if (e && e.step_index !== undefined) {
      for (const c of Array.isArray(e.tool_calls) ? e.tool_calls : []) if (c?.name) onCall(String(c.name), c.args ?? {});
      if (e.error) onFailure(lastTool ?? "unknown", typeof e.error === "string" ? e.error : JSON.stringify(e.error));
      continue;
    }
    // Codex rollouts (~/.codex/sessions/.../rollout-*.jsonl): response_item payloads and
    // `compacted` records.
    if (e?.type === "compacted") {
      out.compactions.push({ trigger: null, preTokens: null });
      continue;
    }
    if (e?.type === "response_item" && e.payload && typeof e.payload === "object") {
      const p = e.payload;
      if (p.type === "function_call" || p.type === "custom_tool_call" || p.type === "local_shell_call") {
        const name = String(p.name ?? p.type);
        if (p.call_id) toolById.set(p.call_id, name);
        let input = p.input ?? p.arguments ?? p.action ?? {};
        if (typeof input === "string") {
          try {
            input = JSON.parse(input);
          } catch {
            /* free text (a patch or a script) */
          }
        }
        onCall(name, input);
        if (name === "spawn_agent") bump(out.agents, String(input?.agent_type ?? input?.agent ?? "codex-agent"));
      } else if (/_output$/.test(String(p.type))) {
        const body = typeof p.output === "string" ? p.output : Array.isArray(p.output) ? p.output.map((x) => x?.text ?? "").join("\n") : JSON.stringify(p.output ?? "");
        const failed = /^Script failed\b/.test(body) || /^(?:Process exited with code|Exit code:?)\s*[1-9]\d*/im.test(body.split("\n").slice(0, 4).join("\n")) || p.output?.success === false;
        if (failed) onFailure(toolById.get(p.call_id) ?? lastTool ?? "unknown", body.replace(/^(?:Script failed|Wall time:? [\d.]+ seconds?|Output:)\s*$/gm, "").trim());
      }
      continue;
    }
    const content = Array.isArray(e?.message?.content) ? e.message.content : [];
    for (const c of content) {
      if (c?.type === "tool_use") {
        const name = String(c.name ?? "");
        toolById.set(c.id, name);
        onCall(name, c.input);
      } else if (c?.type === "tool_result" && c.is_error) {
        onFailure(toolById.get(c.tool_use_id) ?? "unknown", textOf(c.content));
      }
    }
  }
  return out;
}

/** The session's facts folder: <workspace>/.dodd/sessions/<session>/. */
export function factsDir(ws, sessionId) {
  return path.join(stateDirOf(ws), "sessions", String(sessionId).replace(/[^A-Za-z0-9_-]/g, "_"));
}

/** Lesson ids fired for a session since `sinceIso` (from .dodd/lessons/fired.jsonl). */
function lessonsFiredSince(ws, sessionId, sinceIso) {
  const ids = new Set();
  try {
    const text = fs.readFileSync(path.join(stateDirOf(ws), "lessons", "fired.jsonl"), "utf8");
    for (const line of text.split("\n")) {
      if (!line.includes(sessionId)) continue;
      try {
        const e = JSON.parse(line);
        if (e.session !== sessionId || (sinceIso && String(e.at ?? "") < sinceIso)) continue;
        for (const id of Array.isArray(e.lessons) ? e.lessons : e.lesson ? [e.lesson] : []) if (!String(id).startsWith("stop:")) ids.add(id);
      } catch {
        /* a bad line */
      }
    }
  } catch {
    /* no fire log */
  }
  return [...ids];
}

/** Add one line so that the file holds all of it or none: the whole file is written anew. A half line an earlier
 *  append left is ended first, so it can't swallow this one. A file that can't be read is not replaced. */
function appendWhole(file, line) {
  let old = Buffer.alloc(0);
  try {
    old = fs.readFileSync(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const end = old.length && old[old.length - 1] !== 10 ? "\n" : "";
  writeFileAtomic(file, Buffer.concat([old, Buffer.from(end + line)]));
}

/**
 * Read the transcript since this session's last record, extract its facts and append
 * one record to facts.jsonl. Returns the record, or null (nothing new, no transcript,
 * any error). Never throws.
 */
export function collectFacts(ws, { sessionId, transcriptPath, harness = "claude-code", event = "stop", now = new Date() }) {
  try {
    if (!ws || !sessionId || !transcriptPath) return null;
    const dir = factsDir(ws, sessionId);
    const offFile = path.join(dir, "facts.offset.json");
    let prev = { offset: 0, at: null };
    try {
      prev = { ...prev, ...JSON.parse(fs.readFileSync(offFile, "utf8")) };
    } catch {
      /* first record */
    }
    const size = fs.statSync(transcriptPath).size;
    if (size < prev.offset) prev.offset = 0; // a new or rewritten transcript
    if (size === prev.offset) return null;
    const from = Math.max(prev.offset, size - FACTS_READ_MAX);
    const fd = fs.openSync(transcriptPath, "r");
    let text = "";
    try {
      const buf = Buffer.alloc(size - from);
      text = buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, from));
    } finally {
      fs.closeSync(fd);
    }
    const facts = extractFacts(text, { notFailures: readNotFailures(ws) });
    const at = now.toISOString();
    const record = { v: FACTS_VERSION, at, session: sessionId, harness, event, from, to: size, ...facts, lessons: lessonsFiredSince(ws, sessionId, prev.at) };
    fs.mkdirSync(dir, { recursive: true });
    appendWhole(path.join(dir, "facts.jsonl"), `${JSON.stringify(record)}\n`);
    writeFileAtomic(offFile, JSON.stringify({ offset: size, at }));
    return record;
  } catch {
    return null;
  }
}

/** Every session's facts records: [{ session, records }], newest record first. Never throws. */
export function listFacts(ws, { sinceIso = null } = {}) {
  const root = path.join(stateDirOf(ws), "sessions");
  const out = [];
  let names = [];
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return out;
  }
  for (const name of names) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, name, "facts.jsonl"), "utf8");
    } catch {
      continue;
    }
    const records = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (r?.v === FACTS_VERSION && (!sinceIso || String(r.at) >= sinceIso)) records.push(r);
      } catch {
        /* a bad line */
      }
    }
    if (records.length) out.push({ session: records[0].session ?? name, records: records.sort((a, b) => String(b.at).localeCompare(String(a.at))) });
  }
  return out.sort((a, b) => String(b.records[0].at).localeCompare(String(a.records[0].at)));
}

/**
 * Totals across sessions: tools, skills, agents, and each error / denial signature with
 * the number of sessions it appeared in. `minSessions` filters the signatures.
 */
export function aggregateFacts(list, { minSessions = 1 } = {}) {
  const totals = { sessions: list.length, tools: {}, skills: {}, agents: {}, compactions: 0, retries: 0, lessons: {}, errors: [], denied: [] };
  const sigs = { errors: new Map(), denied: new Map() };
  for (const { session, records } of list) {
    for (const r of records) {
      for (const k of ["tools", "skills", "agents"]) for (const [n, c] of Object.entries(r[k] ?? {})) totals[k][n] = (totals[k][n] ?? 0) + c;
      totals.compactions += (r.compactions ?? []).length;
      totals.retries += (r.retries ?? []).reduce((a, x) => a + (x.n ?? 0), 0);
      for (const id of r.lessons ?? []) totals.lessons[id] = (totals.lessons[id] ?? 0) + 1;
      for (const kind of ["errors", "denied"]) {
        for (const x of r[kind] ?? []) {
          const key = `${x.tool}\u0000${x.sig}`;
          const hit = sigs[kind].get(key) ?? { tool: x.tool, sig: x.sig, n: 0, sessions: new Set() };
          hit.n += x.n ?? 1;
          hit.sessions.add(session);
          sigs[kind].set(key, hit);
        }
      }
    }
  }
  for (const kind of ["errors", "denied"]) {
    totals[kind] = [...sigs[kind].values()]
      .map((x) => ({ tool: x.tool, sig: x.sig, n: x.n, sessions: x.sessions.size }))
      .filter((x) => x.sessions >= minSessions)
      .sort((a, b) => b.sessions - a.sessions || b.n - a.n);
  }
  return totals;
}
