// Local, read-only readers for each harness's active model and effort and its
// 5-hour / 7-day usage windows: Claude Code, Codex and Antigravity.
//
// No network, no writes, no child processes. Every reader fails soft: a missing
// or torn file gives nulls, never a throw. Built for the model advisor hook
// (plugins/dodd/hooks/model-advisor.mjs), which runs on every prompt, so each
// reader touches a handful of small files or the tail of one large one.
//
// Sources (shapes checked on real files, 2026-11-18):
//   Claude Code  <claude>/state/rate-limits.json, written by a statusline command
//                from the JSON Claude Code passes it (model, context_window,
//                rate_limits.five_hour / seven_day .used_percentage); the default
//                model and effort from settings.json (`model`, `effortLevel`).
//   Codex        the newest <codex>/sessions/YYYY/MM/DD/rollout-*.jsonl:
//                `turn_context` (payload.model, payload.effort) and `event_msg`
//                payload.rate_limits.primary (300 min) / .secondary (10080 min)
//                { used_percent, window_minutes, resets_at }; config.toml
//                top-level `model` / `model_reasoning_effort` as the default.
//   Antigravity  <USER_SETTINGS_CHANGE> blocks ("changed setting `Model
//                Selection` from X to <Model> (<Effort>).") in the raw prompt or
//                the conversation's transcript.jsonl. No usage percentages are
//                kept on disk, so only the model's quota pool (5-hour or 7-day)
//                is known.
//
// Directories: CLAUDE_CONFIG_DIR (default ~/.claude), CODEX_HOME (default
// ~/.codex), AGY_HOME or ANTIGRAVITY_HOME (default ~/.gemini).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { modelPool } from "./models.mjs";

export const HARNESSES = ["claude-code", "antigravity", "codex"];
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** A model name safe to echo into agent context: letters, digits, `._ ()-`, at most 48 chars. */
export const MODEL_NAME_RE = /^[a-zA-Z0-9._ ()-]{1,48}$/;

export const FIVE_HOUR_MIN = 300;
export const SEVEN_DAY_MIN = 10080;

/** Thresholds (used %) at which a window counts as near exhaustion, by task weight. */
export const QUOTA_THRESHOLDS = {
  fiveHour: { quick: null, short: 90, medium: 80, long: 80 },
  sevenDay: { quick: null, short: 85, medium: 85, long: 85 },
};

const ANSI_RE = /\u001b\[[0-9;]*m/g;

/** The trimmed name when it passes MODEL_NAME_RE, else null. */
export function safeModelName(s) {
  if (typeof s !== "string") return null;
  const t = s.replace(ANSI_RE, "").trim();
  return MODEL_NAME_RE.test(t) ? t : null;
}

/** A known effort level in lower case, else null. */
export function safeEffort(s) {
  const e = typeof s === "string" ? s.trim().toLowerCase() : "";
  return EFFORTS.includes(e) ? e : null;
}

export function harnessDirs(env = process.env, home = os.homedir()) {
  const agyHome = env.AGY_HOME || env.ANTIGRAVITY_HOME || path.join(home, ".gemini");
  return {
    claude: env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
    codex: env.CODEX_HOME || path.join(home, ".codex"),
    antigravity: path.join(agyHome, "antigravity"),
  };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function mtimeMs(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** The last `bytes` of a file as text; `whole` when that is the entire file. Throws when unreadable. */
export function readTail(file, bytes) {
  const st = fs.statSync(file);
  const n = Math.min(st.size, bytes);
  const buf = Buffer.alloc(n);
  const fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, buf, 0, n, st.size - n);
  } finally {
    fs.closeSync(fd);
  }
  return { text: buf.toString("utf8"), whole: n === st.size };
}

/** Complete lines of a tail, newest first. */
function tailLines(tail) {
  const lines = tail.text.split("\n");
  if (!tail.whole) lines.shift(); // a partial first line
  return lines.reverse();
}

/** epoch seconds, epoch ms or an ISO string -> ms, else null. */
export function toMs(v) {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && v.trim()) {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return toMs(Number(v));
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

const pct = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Math.max(0, Math.min(100, Number(v))) : null);

/**
 * One usage window as of `nowMs`: { usedPct, resetsAt, reset, stale }.
 * A window whose reset time has passed has reset (0 %); a reading older than the
 * window itself, with no reset time, is stale (usedPct null).
 */
export function windowState({ usedPct, resetsAt, updatedAt, windowMinutes }, nowMs = Date.now()) {
  const used = pct(usedPct);
  const resetMs = toMs(resetsAt);
  const updMs = toMs(updatedAt);
  if (used === null) return null;
  if (resetMs !== null && resetMs <= nowMs) return { usedPct: 0, resetsAt: new Date(resetMs).toISOString(), reset: true, stale: false };
  if (resetMs === null && updMs !== null && windowMinutes && nowMs - updMs > windowMinutes * 60_000) {
    return { usedPct: null, resetsAt: null, reset: false, stale: true };
  }
  return { usedPct: used, resetsAt: resetMs !== null ? new Date(resetMs).toISOString() : null, reset: false, stale: false };
}

// ---------------------------------------------------------------------------
// Claude Code

/** Claude Code's quota pool for a model, from models.json (Fable draws on usage credits, the rest 5h+7d). */
export function claudePool(model) {
  return modelPool("claude-code", model) ?? "5h+7d";
}

/**
 * { harness, model, effort, source, contextUsedPct, windows: { fiveHour, sevenDay }, pool, updatedAt }.
 * `sessionId`: the rate-limits file's model counts only when it was written by this
 * session (the limits are account-wide and always count). `projectDirs`: folders
 * whose .claude/settings(.local).json can set the default model before the user's.
 */
export function readClaudeCode({ dir, now = Date.now(), sessionId = null, projectDirs = [], env = process.env } = {}) {
  const out = { harness: "claude-code", model: null, effort: null, source: null, contextUsedPct: null, windows: { fiveHour: null, sevenDay: null }, pool: null, updatedAt: null };
  if (!dir) return out;
  const rlFile = path.join(dir, "state", "rate-limits.json");
  const rl = readJson(rlFile);
  if (rl && typeof rl === "object") {
    const updatedAt = toMs(rl.updatedAt) ?? mtimeMs(rlFile);
    out.updatedAt = updatedAt ? new Date(updatedAt).toISOString() : null;
    const r = rl.rate_limits ?? rl.rateLimits ?? {};
    const fh = r.five_hour ?? r.fiveHour;
    const sd = r.seven_day ?? r.sevenDay;
    if (fh) out.windows.fiveHour = windowState({ usedPct: fh.used_percentage ?? fh.usedPct, resetsAt: fh.resets_at ?? fh.resetsAt, updatedAt, windowMinutes: FIVE_HOUR_MIN }, now);
    if (sd) out.windows.sevenDay = windowState({ usedPct: sd.used_percentage ?? sd.usedPct, resetsAt: sd.resets_at ?? sd.resetsAt, updatedAt, windowMinutes: SEVEN_DAY_MIN }, now);
    const sameSession = !!sessionId && (rl.session_id ?? rl.sessionId) === sessionId;
    if (sameSession) {
      const cw = rl.context_window ?? rl.contextWindow;
      out.contextUsedPct = pct(cw?.used_percentage ?? cw?.usedPct);
      const m = rl.model;
      const name = safeModelName(typeof m === "string" ? m : (m?.id ?? m?.display_name));
      if (name) {
        out.model = name;
        out.source = "statusline";
      }
      const e = safeEffort(rl.effort ?? rl.effortLevel);
      if (e) out.effort = e;
    }
  }
  if (!out.model || !out.effort) {
    const envModel = safeModelName(env.ANTHROPIC_MODEL);
    const files = [...projectDirs.flatMap((d) => [path.join(d, ".claude", "settings.local.json"), path.join(d, ".claude", "settings.json")]), path.join(dir, "settings.json")];
    let setModel = null;
    let setEffort = null;
    for (const f of files) {
      const s = readJson(f);
      if (!s || typeof s !== "object") continue;
      setModel ??= safeModelName(s.model);
      setEffort ??= safeEffort(s.effortLevel);
      if (setModel && setEffort) break;
    }
    if (!out.model && (envModel || setModel)) {
      out.model = envModel || setModel;
      out.source = envModel ? "env" : "settings";
    }
    if (!out.effort) out.effort = safeEffort(env.CLAUDE_EFFORT) || setEffort;
  }
  out.pool = claudePool(out.model);
  return out;
}

// ---------------------------------------------------------------------------
// Codex

/** Top-level `key = "value"` / `key = value` pairs of a TOML file (before the first [table]). */
export function parseTomlTop(text) {
  const out = {};
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("[")) break;
    const m = /^([A-Za-z0-9_.-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^#\s][^#]*?))\s*(?:#.*)?$/.exec(line);
    if (m) out[m[1]] = m[2] ?? m[3] ?? m[4];
  }
  return out;
}

/** The most recently written rollout-*.jsonl in the newest non-empty YYYY/MM/DD folder of <codex>/sessions, or null. */
export function newestRollout(sessionsDir) {
  const ls = (d) => {
    try {
      return fs
        .readdirSync(d, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^\d+$/.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => Number(b) - Number(a));
    } catch {
      return [];
    }
  };
  for (const y of ls(sessionsDir)) {
    for (const m of ls(path.join(sessionsDir, y))) {
      for (const d of ls(path.join(sessionsDir, y, m))) {
        const dayDir = path.join(sessionsDir, y, m, d);
        let names = [];
        try {
          names = fs.readdirSync(dayDir);
        } catch {
          continue;
        }
        let best = null;
        for (const n of names) {
          if (!/^rollout-.*\.jsonl$/.test(n)) continue;
          const f = path.join(dayDir, n);
          const t = mtimeMs(f);
          if (t !== null && (!best || t > best.t)) best = { file: f, t };
        }
        if (best) return best.file;
      }
    }
  }
  return null;
}

/** { model, effort, rateLimits, at } from the tail of a Codex rollout file; widens 256 KB -> 2 MB until both are found. */
export function readRollout(file) {
  const out = { model: null, effort: null, rateLimits: null, at: null };
  if (!file) return out;
  for (const bytes of [256 * 1024, 2 * 1024 * 1024]) {
    let tail;
    try {
      tail = readTail(file, bytes);
    } catch {
      return out;
    }
    for (const line of tailLines(tail)) {
      if (!line) continue;
      const isCtx = !out.model && line.includes('"turn_context"');
      const isRl = !out.rateLimits && line.includes('"rate_limits"');
      if (!isCtx && !isRl) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (isCtx && o.type === "turn_context") {
        out.model = safeModelName(o.payload?.model);
        out.effort = safeEffort(o.payload?.effort ?? o.payload?.reasoning_effort);
      }
      if (isRl && o.payload?.rate_limits && typeof o.payload.rate_limits === "object") {
        out.rateLimits = o.payload.rate_limits;
        out.at = o.timestamp ?? null;
      }
      if (out.model && out.rateLimits) return out;
    }
    if (tail.whole) break;
  }
  return out;
}

/** Is this a Codex rollout's path? /rollout-.*\.jsonl$/.test(file) */
export function isRolloutPath(file) {
  const text = String(file);
  const at = text.lastIndexOf("rollout-");
  return at !== -1 && text.endsWith(".jsonl") && !/[\n\r\u2028\u2029]/.test(text.slice(at));
}

/**
 * { harness, model, effort, source, windows: { fiveHour, sevenDay }, plan, pool, updatedAt }.
 * `transcriptPath`: the current Codex session's rollout (for its model); the
 * limits come from the newest rollout, since they are account-wide.
 */
export function readCodex({ dir, now = Date.now(), transcriptPath = null } = {}) {
  const out = { harness: "codex", model: null, effort: null, source: null, windows: { fiveHour: null, sevenDay: null }, plan: null, pool: "5h+7d", updatedAt: null };
  if (!dir) return out;
  const newest = newestRollout(path.join(dir, "sessions"));
  const own = transcriptPath && isRolloutPath(transcriptPath) ? readRollout(transcriptPath) : null;
  const latest = newest && newest !== transcriptPath ? readRollout(newest) : own ?? readRollout(newest);
  if (own?.model) {
    out.model = own.model;
    out.effort = own.effort;
    out.source = "rollout";
  }
  const rl = latest?.rateLimits ?? own?.rateLimits;
  if (rl) {
    const at = (latest?.rateLimits ? latest.at : own?.at) ?? null;
    out.updatedAt = toMs(at) ? new Date(toMs(at)).toISOString() : null;
    const wins = [rl.primary, rl.secondary].filter((w) => w && typeof w === "object");
    const fh = wins.find((w) => Number(w.window_minutes) === FIVE_HOUR_MIN) ?? (rl.primary && !(Number(rl.primary.window_minutes) === SEVEN_DAY_MIN) ? rl.primary : null);
    const sd = wins.find((w) => Number(w.window_minutes) === SEVEN_DAY_MIN) ?? (rl.secondary && rl.secondary !== fh ? rl.secondary : null);
    if (fh) out.windows.fiveHour = windowState({ usedPct: fh.used_percent, resetsAt: fh.resets_at, updatedAt: at, windowMinutes: FIVE_HOUR_MIN }, now);
    if (sd) out.windows.sevenDay = windowState({ usedPct: sd.used_percent, resetsAt: sd.resets_at, updatedAt: at, windowMinutes: SEVEN_DAY_MIN }, now);
    out.plan = typeof rl.plan_type === "string" && /^[a-z0-9_-]{1,20}$/i.test(rl.plan_type) ? rl.plan_type : null;
  }
  if (!out.model) {
    let cfg = {};
    try {
      cfg = parseTomlTop(fs.readFileSync(path.join(dir, "config.toml"), "utf8"));
    } catch {
      // no config
    }
    const m = safeModelName(cfg.model);
    if (m) {
      out.model = m;
      out.effort = safeEffort(cfg.model_reasoning_effort);
      out.source = "config";
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Antigravity

const SETTINGS_BLOCK_RE = /<USER_SETTINGS_CHANGE>([\s\S]*?)<\/USER_SETTINGS_CHANGE>/gi;
const MODEL_SELECTION_RE = /changed setting `?Model Selection`? from [\s\S]*? to (.+?)\.(?=\s|$)/i;

/** "Claude Opus 5.5 (High)" -> { label, name: "Claude Opus 5.5", model: "claude-opus-5.5", effort: "high" }. */
export function parseAgyModelLabel(label) {
  const safe = safeModelName(label);
  if (!safe) return null;
  const m = /^(.*?)\s*\((low|medium|high|xhigh|max)\)$/i.exec(safe);
  const name = (m ? m[1] : safe).trim();
  if (!name) return null;
  const model = name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return { label: safe, name, model, effort: m ? m[2].toLowerCase() : null };
}

/**
 * The newest model selection in Antigravity text, or null. Only system-written
 * <USER_SETTINGS_CHANGE> blocks count: the user's own words (<USER_REQUEST>) are
 * removed first, so a prompt that quotes such a block changes nothing.
 */
export function parseAgySettingsChange(text) {
  const s = String(text ?? "").replace(/<USER_REQUEST>[\s\S]*?(<\/USER_REQUEST>|$)/gi, " ");
  let found = null;
  for (const b of s.matchAll(SETTINGS_BLOCK_RE)) {
    const m = MODEL_SELECTION_RE.exec(b[1]);
    if (!m) continue;
    const parsed = parseAgyModelLabel(m[1]);
    if (parsed) found = parsed;
  }
  return found;
}

/** The newest model selection recorded in an Antigravity transcript.jsonl (USER_INPUT steps only), or null. */
export function agyModelFromTranscript(file) {
  if (!file) return null;
  for (const bytes of [256 * 1024, 2 * 1024 * 1024]) {
    let tail;
    try {
      tail = readTail(file, bytes);
    } catch {
      return null;
    }
    for (const line of tailLines(tail)) {
      if (!line || !line.includes("USER_SETTINGS_CHANGE") || !line.includes('"USER_INPUT"')) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.type !== "USER_INPUT") continue;
      const found = parseAgySettingsChange(typeof o.content === "string" ? o.content : JSON.stringify(o.content ?? ""));
      if (found) return found;
    }
    if (tail.whole) break;
  }
  return null;
}

/** Antigravity's quota pool for a model id, from models.json (7d or 5h, else null). */
export function agyPool(model) {
  return modelPool("antigravity", model);
}

export function agyTranscriptPath(dir, conversationId) {
  if (!dir || !/^[A-Za-z0-9_-]{1,80}$/.test(String(conversationId ?? ""))) return null;
  return path.join(dir, "brain", conversationId, ".system_generated", "logs", "transcript.jsonl");
}

/**
 * { harness, model, name, label, effort, source, pool, windows, tracked: false }.
 * The raw PreInvocation prompt wins (it carries the block on the prompt that
 * changed the model, including the first); else the transcript's newest block.
 */
export function readAntigravity({ dir, conversationId = null, rawPrompt = null, transcriptPath = null } = {}) {
  const out = { harness: "antigravity", model: null, name: null, label: null, effort: null, source: null, pool: null, windows: { fiveHour: null, sevenDay: null }, tracked: false };
  let found = rawPrompt ? parseAgySettingsChange(rawPrompt) : null;
  if (found) out.source = "prompt";
  else {
    found = agyModelFromTranscript(transcriptPath || agyTranscriptPath(dir, conversationId));
    if (found) out.source = "transcript";
  }
  if (found) {
    out.model = found.model;
    out.name = found.name;
    out.label = found.label;
    out.effort = found.effort;
    out.pool = agyPool(found.model);
  }
  return out;
}

// ---------------------------------------------------------------------------
// All harnesses, and the risk call

/**
 * Every harness's reading. `current` names the harness this call runs in, so its
 * session-specific inputs (sessionId, transcriptPath, rawPrompt) go to the right reader.
 */
export function readQuotas({ env = process.env, now = Date.now(), current = null, sessionId = null, transcriptPath = null, rawPrompt = null, projectDirs = [], dirs = harnessDirs(env) } = {}) {
  const mine = (h) => current === h;
  const safe = (fn) => {
    try {
      return fn();
    } catch {
      return null;
    }
  };
  return {
    "claude-code": safe(() => readClaudeCode({ dir: dirs.claude, now, sessionId: mine("claude-code") ? sessionId : null, projectDirs, env })),
    codex: safe(() => readCodex({ dir: dirs.codex, now, transcriptPath: mine("codex") ? transcriptPath : null })),
    antigravity: safe(() => readAntigravity({ dir: dirs.antigravity, conversationId: mine("antigravity") ? sessionId : null, rawPrompt: mine("antigravity") ? rawPrompt : null, transcriptPath: mine("antigravity") ? transcriptPath : null })),
  };
}

/**
 * The window nearest exhaustion for a task of `weight` (quick|short|medium|long):
 * { window: "5h"|"7d", usedPct, threshold } when one is at or over its threshold, else null.
 */
export function quotaRisk(reading, weight = "medium") {
  if (!reading?.windows) return null;
  const hits = [];
  const fh = reading.windows.fiveHour?.usedPct;
  const sd = reading.windows.sevenDay?.usedPct;
  const t5 = QUOTA_THRESHOLDS.fiveHour[weight];
  const t7 = QUOTA_THRESHOLDS.sevenDay[weight];
  if (typeof fh === "number" && t5 != null && fh >= t5) hits.push({ window: "5h", usedPct: fh, threshold: t5 });
  if (typeof sd === "number" && t7 != null && sd >= t7) hits.push({ window: "7d", usedPct: sd, threshold: t7 });
  if (!hits.length) return null;
  return hits.sort((a, b) => b.usedPct - b.threshold - (a.usedPct - a.threshold))[0];
}

/** "healthy" (every known window under the medium-task thresholds), "low" (one at or over) or "untracked" (none known). */
export function quotaHealth(reading) {
  const w = reading?.windows;
  const known = [w?.fiveHour?.usedPct, w?.sevenDay?.usedPct].filter((v) => typeof v === "number");
  if (!known.length) return "untracked";
  return quotaRisk(reading, "medium") ? "low" : "healthy";
}

/** "5h 18% used, 7d 42% used" for the windows that are known, else "". */
export function describeWindows(reading) {
  const w = reading?.windows;
  const parts = [];
  if (typeof w?.fiveHour?.usedPct === "number") parts.push(`5h ${Math.round(w.fiveHour.usedPct)}% used`);
  if (typeof w?.sevenDay?.usedPct === "number") parts.push(`7d ${Math.round(w.sevenDay.usedPct)}% used`);
  return parts.join(", ");
}
