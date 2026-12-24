// Session logs (session-roots.mjs lists the folders): parse them, check them against
// their schema, and pull out what the learning loop needs: lesson candidates and
// recurrences of known lessons.
//
// A log is Markdown with YAML in fenced ```yaml blocks. Each session folder has at most
// one log, read from one of two files:
//   - interaction-log.md (schema 2, the full log: skills-used, agents-used,
//     friction-signals, lesson-candidates, improvement-candidates), or older (v1);
//   - summary.md with `schema: 3` (the default lean log: the summary itself, with one
//     YAML block holding friction-signals and improvement-candidates).
// When both exist, interaction-log.md is the log (a full log's summary.md carries no
// YAML block), so no signal is counted twice. Older logs are read tolerantly (a
// recurrence or a candidate is still picked up) and reported as legacy, never as broken.

import fs from "node:fs";
import path from "node:path";
import { CATEGORIES, ID_RE, SEVERITIES, SUMMARY_MAX, parseFrontmatter, yamlLib } from "./store.mjs";
import { listSessionFolders } from "./session-roots.mjs";

/** The friction-signal types of schema v2 (the v1 logs used 107 different values). */
export const SIGNAL_TYPES = [
  "tooling-limit",
  "wrong-direction",
  "iteration-on-content",
  "convention-mismatch",
  "workaround",
  "retry",
  "assumption-fail",
  "scope-creep",
  "missed-agent-dispatch",
  "user-correction",
  "missing-context",
];

/** The most characters one YAML block of a log may have. A log written by hand or by the skills
 *  stays far below it; a longer block is reported and skipped, not parsed. */
export const YAML_BLOCK_MAX = 100_000;

/** The text of every ```yaml block, up to the next line that starts with ```. The text is read
 *  once: matchAll(/```ya?ml[^\n]*\r?\n([\s\S]*?)\r?\n```/g). */
export function yamlBlocks(text) {
  const blocks = [];
  const open = /```ya?ml/g;
  while (open.test(text)) {
    const from = text.indexOf("\n", open.lastIndex) + 1;
    const close = from ? text.indexOf("\n```", from) : -1;
    if (close === -1) break; // nothing after this closes a block either
    blocks.push(text.slice(from, close > from && text[close - 1] === "\r" ? close - 1 : close));
    open.lastIndex = close + 4;
  }
  return blocks;
}

/** The first 2000 characters of a file, or "" (a log's frontmatter fits). */
function headOf(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(2000);
    return buf.toString("utf8", 0, fs.readSync(fd, buf, 0, buf.length, 0));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Does a summary.md declare the lean log (`schema: 3` in its frontmatter)? */
export function isSchema3Summary(head) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(head ?? ""))?.[1];
  return !!fm && /^schema:\s*["']?3["']?\s*(#.*)?$/m.test(fm);
}

/** The log of every session folder that has one (session-roots.mjs), newest session first:
 *  its interaction-log.md, else its summary.md when that declares `schema: 3`. */
export function listLogs(ws, { headText = headOf } = {}) {
  const out = [];
  for (const s of listSessionFolders(path.join(ws, "content"))) {
    for (const name of ["interaction-log.md", "summary.md"]) {
      const file = path.join(s.abs, name);
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        continue; // not in this session
      }
      if (name === "summary.md" && !isSchema3Summary(headText(file))) break;
      out.push({ file, rel: `${s.rel}/${name}`, mission: s.parent.slug, parent: s.parent, session: s.name, mtimeMs: st.mtimeMs, size: st.size });
      break;
    }
  }
  return out.sort((a, b) => b.session.localeCompare(a.session));
}

/**
 * Parse one log's text. Returns { frontmatter, data, blocks, errors } where `data` merges
 * the top-level keys of every YAML block. A block that does not parse, or is longer than
 * YAML_BLOCK_MAX, is reported and skipped; the rest still count.
 */
export function parseLog(text) {
  const yaml = yamlLib();
  const frontmatter = parseFrontmatter(text) ?? {};
  const data = {};
  const errors = [];
  let blocks = 0;
  if (!yaml) return { frontmatter, data, blocks, errors: ["the yaml parser is not available"] };
  for (const block of yamlBlocks(text)) {
    blocks++;
    if (block.length > YAML_BLOCK_MAX) {
      errors.push(`YAML block ${blocks} is ${block.length} characters and was skipped; the limit is ${YAML_BLOCK_MAX}`);
      continue;
    }
    try {
      const v = yaml.parse(block);
      if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(data, v);
      else errors.push(`YAML block ${blocks} is not a mapping`);
    } catch (e) {
      errors.push(`YAML block ${blocks} does not parse: ${String(e.message).split("\n")[0]}`);
    }
  }
  return { frontmatter, data, blocks, errors };
}

const str = (v) => typeof v === "string" && v.trim().length > 0;

/** Check one candidate draft: { title, summary, category, id?, severity?, triggers?, detail? }. */
export function validateCandidate(c) {
  const errors = [];
  if (!c || typeof c !== "object") return ["a lesson-candidate must be a mapping"];
  if (!str(c.title)) errors.push("lesson-candidate.title is required");
  if (!str(c.summary)) errors.push("lesson-candidate.summary is required");
  else if (c.summary.length > SUMMARY_MAX) errors.push(`lesson-candidate.summary is ${c.summary.length} chars; the limit is ${SUMMARY_MAX}`);
  if (c.category !== undefined && !CATEGORIES.includes(c.category)) errors.push(`lesson-candidate.category must be one of ${CATEGORIES.join(", ")}`);
  if (c.severity !== undefined && !SEVERITIES.includes(c.severity)) errors.push(`lesson-candidate.severity must be one of ${SEVERITIES.join(", ")}`);
  if (c.id !== undefined && !(typeof c.id === "string" && ID_RE.test(c.id))) errors.push("lesson-candidate.id must be lower-case letters, digits and -");
  if (c.triggers !== undefined && (typeof c.triggers !== "object" || Array.isArray(c.triggers))) errors.push("lesson-candidate.triggers must be a mapping");
  return errors;
}

/** Where an improvement belongs (core docs/shipping.md, "Where a change goes"). */
export const LAYERS = ["core", "pack", "workspace", "lesson", "unsure"];
export const IMPROVEMENT_SUMMARY_MAX = 600;
export const IMPROVEMENT_DETAIL_MAX = 2000;

/** Check one improvement candidate: { title, summary, layer?, evidence?, detail? }. */
export function validateImprovement(c) {
  const errors = [];
  if (!c || typeof c !== "object" || Array.isArray(c)) return ["an improvement-candidate must be a mapping"];
  if (!str(c.title)) errors.push("title is required");
  else if (c.title.length > 160) errors.push(`title is ${c.title.length} chars; the limit is 160`);
  if (!str(c.summary)) errors.push("summary is required");
  else if (c.summary.length > IMPROVEMENT_SUMMARY_MAX) errors.push(`summary is ${c.summary.length} chars; the limit is ${IMPROVEMENT_SUMMARY_MAX}`);
  if (c.layer !== undefined && !LAYERS.includes(c.layer)) errors.push(`layer must be one of ${LAYERS.join(", ")}`);
  if (c.evidence !== undefined && !str(c.evidence) && !(Array.isArray(c.evidence) && c.evidence.every(str))) errors.push("evidence must be a string or a list of strings");
  if (c.detail !== undefined && !str(c.detail)) errors.push("detail must be a string");
  else if (str(c.detail) && c.detail.length > IMPROVEMENT_DETAIL_MAX) errors.push(`detail is ${c.detail.length} chars; the limit is ${IMPROVEMENT_DETAIL_MAX}`);
  return errors;
}

/** The valid improvement candidates in a parsed log or report: [{ key, draft }]. */
export function extractImprovements(parsed) {
  const list = Array.isArray(parsed.data["improvement-candidates"]) ? parsed.data["improvement-candidates"] : [];
  const out = [];
  list.forEach((c, i) => {
    if (validateImprovement(c).length) return;
    const evidence = Array.isArray(c.evidence) ? c.evidence : str(c.evidence) ? [c.evidence] : [];
    out.push({ key: `improvement-${i}`, draft: { title: c.title.trim(), summary: c.summary.trim(), layer: c.layer ?? "unsure", evidence, ...(str(c.detail) ? { detail: c.detail.trim() } : {}) } });
  });
  return out;
}

/** Intake diagnostics concern the data a collector consumes, not optional prose
 * or session-only frontmatter (reports are also valid intake sources). */
export function intakeProblems(parsed, kind) {
  const errors = [...parsed.errors];
  const list = (name) => {
    const value = parsed.data[name];
    if (value !== undefined && !Array.isArray(value)) errors.push(`${name} must be a list`);
    return Array.isArray(value) ? value : [];
  };
  if (kind === "proposal") {
    list("improvement-candidates").forEach((c, i) => validateImprovement(c).forEach((e) => errors.push(`improvement-candidates[${i}]: ${e}`)));
  } else {
    list("lesson-candidates").forEach((c, i) => validateCandidate(c).forEach((e) => errors.push(`lesson-candidates[${i}]: ${e}`)));
    list("friction-signals").forEach((s, i) => {
      if (!s || typeof s !== "object") { errors.push(`friction-signals[${i}] must be a mapping`); return; }
      if (s["lesson-candidate"] !== undefined) validateCandidate(s["lesson-candidate"]).forEach((e) => errors.push(`friction-signals[${i}]: ${e}`));
      if (s["recurrence-of"] !== undefined && !(typeof s["recurrence-of"] === "string" && ID_RE.test(s["recurrence-of"]))) errors.push(`friction-signals[${i}].recurrence-of must be a lesson id`);
    });
  }
  return errors;
}
/** The lean log (schema 3) keeps the friction list short: more is a warning, not an error. */
export const SCHEMA3_SIGNALS_MAX = 5;

/**
 * Validate a parsed log against its schema. `lessonIds` (a Set) lets recurrence-of be
 * checked against the store. Returns { schema, errors, warnings }:
 *   - schema 2: interaction-log.md with `schema: 2`, held to the full schema;
 *   - schema 3: summary.md with `schema: 3` (the lean log): `type: session` and a date;
 *     friction-signals optional (absent means none), each needing only `type` and `what`;
 *   - otherwise schema 1, with only warnings.
 */
export function validateLog(parsed, lessonIds = null) {
  const declared = Number(parsed.frontmatter.schema);
  const v3 = declared === 3;
  const v2 = declared === 2;
  const strict = v2 || v3;
  const errors = [...parsed.errors];
  const warnings = [];
  const bad = (msg) => (strict ? errors : warnings).push(msg);
  const fm = parsed.frontmatter;
  if (v2) {
    if (fm.type !== "interaction-log") errors.push('frontmatter type must be "interaction-log"');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fm.date ?? "").slice(0, 10))) errors.push("frontmatter date must be YYYY-MM-DD");
    if (!str(fm.session)) errors.push("frontmatter session is required");
  }
  if (v3) {
    if (fm.type !== "session") errors.push('frontmatter type must be "session"');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fm.date ?? "").slice(0, 10))) errors.push("frontmatter date must be YYYY-MM-DD");
    if (![fm.session_id, fm.claude_session, fm.codex_session, fm.antigravity_session].some(str)) warnings.push("no session_id in the frontmatter: the session will show as untracked");
  }
  const signals = parsed.data["friction-signals"];
  if (signals === undefined) {
    if (!v3) bad("no friction-signals block (write friction-signals: [] when there was none)");
  } else if (!Array.isArray(signals)) bad("friction-signals must be a list");
  else {
    if (v3 && signals.length > SCHEMA3_SIGNALS_MAX) warnings.push(`${signals.length} friction signals; the lean log keeps at most ${SCHEMA3_SIGNALS_MAX} (the important ones)`);
    signals.forEach((s, i) => {
      const at = `friction-signals[${i}]`;
      if (!s || typeof s !== "object") return bad(`${at} must be a mapping`);
      if (!SIGNAL_TYPES.includes(s.type)) bad(`${at}.type "${s.type}" is not one of ${SIGNAL_TYPES.join(", ")}`);
      // Schema 3: severity is optional (low when left out); root-cause and improvement too.
      if (!(v3 && s.severity === undefined) && !SEVERITIES.includes(s.severity)) bad(`${at}.severity must be one of ${SEVERITIES.join(", ")}`);
      for (const k of v3 ? ["what"] : ["what", "root-cause", "improvement"]) if (!str(s[k])) bad(`${at}.${k} is required`);
      if (s["recurrence-of"] !== undefined) {
        if (!(typeof s["recurrence-of"] === "string" && ID_RE.test(s["recurrence-of"]))) bad(`${at}.recurrence-of must be a lesson id`);
        else if (lessonIds && !lessonIds.has(s["recurrence-of"])) warnings.push(`${at}.recurrence-of "${s["recurrence-of"]}" is not a lesson in this workspace`);
      }
      if (s.injected !== undefined && typeof s.injected !== "boolean") bad(`${at}.injected must be true or false`);
      if (s.injected !== undefined && s["recurrence-of"] === undefined) warnings.push(`${at}.injected only means something with recurrence-of`);
      if (s["lesson-candidate"] !== undefined) for (const e of validateCandidate(s["lesson-candidate"])) bad(`${at}.${e}`);
    });
  }
  // Coverage is declared by the session author, not inferred from prose. Older
  // logs remain valid; warnings make an explicit incomplete record visible.
  const coverage = parsed.data["friction-coverage"];
  if (coverage !== undefined) {
    if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) bad("friction-coverage must be a mapping");
    else {
      if (!["complete", "partial", "unavailable", "summary-only"].includes(coverage.status)) bad("friction-coverage.status must be complete, partial, unavailable or summary-only");
      if (!str(coverage.note)) bad("friction-coverage.note is required");
      if (coverage.reconciled !== undefined && typeof coverage.reconciled !== "boolean") bad("friction-coverage.reconciled must be true or false");
      if (coverage.unrecorded !== undefined && (!Number.isInteger(coverage.unrecorded) || coverage.unrecorded < 0)) bad("friction-coverage.unrecorded must be a nonnegative integer");
      if (["partial", "unavailable", "summary-only"].includes(coverage.status)) warnings.push(`friction coverage is ${coverage.status}: ${coverage.note || "explain the limitation"}`);
      if (coverage.status === "complete" && coverage.reconciled !== true) warnings.push("friction coverage claims complete without reconciling summary and learnings");
      if (Number.isInteger(coverage.unrecorded) && coverage.unrecorded > 0) warnings.push(`friction coverage has ${coverage.unrecorded} known unrecorded event(s); reconcile the artifacts before claiming complete`);
    }
  }
  const extra = parsed.data["lesson-candidates"];
  if (extra !== undefined) {
    if (!Array.isArray(extra)) bad("lesson-candidates must be a list");
    else extra.forEach((c, i) => validateCandidate(c).forEach((e) => bad(`lesson-candidates[${i}]: ${e}`)));
  }
  // Optional (the idea pipeline, docs/shipping.md "Ideas from sessions"): no schema bump.
  const ideas = parsed.data["improvement-candidates"];
  if (ideas !== undefined) {
    if (!Array.isArray(ideas)) bad("improvement-candidates must be a list");
    else ideas.forEach((c, i) => validateImprovement(c).forEach((e) => bad(`improvement-candidates[${i}].${e}`)));
  }
  return { schema: v3 ? 3 : v2 ? 2 : 1, errors, warnings };
}

/**
 * What the learning loop takes from one log: candidates (from signals' lesson-candidate
 * and the lesson-candidates block) and recurrences (signals' recurrence-of). Only valid
 * candidates are returned, each with its index so its queue id is stable.
 */
export function extractFromLog(parsed) {
  const candidates = [];
  const recurrences = [];
  const signals = Array.isArray(parsed.data["friction-signals"]) ? parsed.data["friction-signals"] : [];
  signals.forEach((s, i) => {
    if (!s || typeof s !== "object") return;
    if (typeof s["recurrence-of"] === "string" && ID_RE.test(s["recurrence-of"])) {
      // `injected` (optional): whether the lesson was in context *before* the problem. The
      // session's fire log cannot tell before from after, so the log's own answer wins.
      recurrences.push({ lesson: s["recurrence-of"], what: str(s.what) ? s.what : "", index: i, injected: typeof s.injected === "boolean" ? s.injected : null });
    }
    const c = s["lesson-candidate"];
    if (c && !validateCandidate(c).length) candidates.push({ key: `signal-${i}`, draft: c, why: str(s["root-cause"]) ? s["root-cause"] : "" });
  });
  const extra = Array.isArray(parsed.data["lesson-candidates"]) ? parsed.data["lesson-candidates"] : [];
  extra.forEach((c, i) => {
    if (c && !validateCandidate(c).length) candidates.push({ key: `candidate-${i}`, draft: c, why: "" });
  });
  // session_id is the key logs write; the harness-named keys are older logs (SESSION_ID_KEYS).
  const fm = parsed.frontmatter;
  const sessionId = [fm.session_id, fm.claude_session, fm.codex_session, fm.antigravity_session].find(str) ?? null;
  return {
    candidates,
    recurrences,
    sessionId,
    /** @deprecated the same value as sessionId; kept for callers written before it. */
    claudeSession: sessionId,
    date: String(parsed.frontmatter.date ?? "").slice(0, 10) || null,
  };
}

/** Read, parse and validate one log file. */
export function readLog(file, lessonIds = null) {
  const text = fs.readFileSync(file, "utf8");
  const parsed = parseLog(text);
  return { parsed, ...validateLog(parsed, lessonIds) };
}
