#!/usr/bin/env node
// Cross-platform Claude Code statusline writer for Dodd's model advisor.
//
// Reads Claude Code's statusline JSON from stdin, atomically writes
// <claude>/state/rate-limits.json (used by packages/core-lib/src/quotas.mjs),
// and either chains to an existing statusline command (`--wrap <cmd>`) or
// prints a short status line. No bash, jq, or PowerShell dependency.
//
// Fail open: always exits 0 so Claude Code's statusline never breaks.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, wholeEnv } from "../../packages/core-lib/src/child-process.mjs";
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", done);
    process.stdin.on("error", done);
    setTimeout(done, 1500).unref();
  }).finally(() => process.stdin.destroy());
}

function writeAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj) + "\n");
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore
    }
    throw e;
  }
}

export function claudeDir(env = process.env, home = os.homedir()) {
  return env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
}

// The two windows of Claude Code's `rate_limits`; `seconds` is the window length.
const WINDOWS = [
  { key: "five_hour", label: "5h", seconds: 5 * 3600 },
  { key: "seven_day", label: "7d", seconds: 7 * 86400 },
];

function formatTimeLeft(seconds) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return "<1m";
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

// `resets_at` is in Unix epoch seconds (https://code.claude.com/docs/en/statusline).
// Returns null when there is nothing current to show: no percentage, or a reset
// time that has passed, so the percentage belongs to the old window.
function formatWindow(win, { label, seconds }, now) {
  const used = win?.used_percentage;
  if (typeof used !== "number" || !Number.isFinite(used)) return null;
  const text = `${label}:${Math.round(used)}%`;
  const resetsAt = win.resets_at;
  if (typeof resetsAt !== "number" || !Number.isFinite(resetsAt)) return text;
  const left = resetsAt - now / 1000;
  if (left <= 0) return null;
  // Further off than the window is long (with an hour for clock skew) is not a
  // real reset time, for example one sent in milliseconds.
  if (left > seconds + 3600) return text;
  return `${text} (${formatTimeLeft(left)})`;
}

export function formatShortStatus(data, home = os.homedir(), now = Date.now()) {
  const model = data?.model?.display_name || data?.model?.id || "Claude";
  let cwd = String(data?.workspace?.current_dir || data?.cwd || "");
  if (cwd && home && cwd.startsWith(home)) cwd = "~" + cwd.slice(home.length);
  const parts = [model, cwd].filter(Boolean);
  const ctx = data?.context_window?.used_percentage;
  if (typeof ctx === "number" && Number.isFinite(ctx)) parts.push(`ctx:${Math.round(ctx)}%`);
  for (const window of WINDOWS) {
    const text = formatWindow(data?.rate_limits?.[window.key], window, now);
    if (text) parts.push(text);
  }
  return parts.join(" ");
}

export function recordRateLimits(raw, { env = process.env, now = new Date().toISOString() } = {}) {
  let data = null;
  try {
    data = JSON.parse(raw || "{}");
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const out = {
    updatedAt: now,
    session_id: data.session_id ?? null,
    model: data.model ?? null,
    context_window: data.context_window ?? null,
    rate_limits: data.rate_limits ?? null,
  };
  const file = path.join(claudeDir(env), "state", "rate-limits.json");
  writeAtomic(file, out);
  return data;
}

function parseWrapArg(argv) {
  const idx = argv.indexOf("--wrap");
  return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : null;
}

/**
 * The shell for the wrapped command. Under Git Bash (MSYSTEM is set) it is that bash: Claude Code
 * ran the command there before it was wrapped, and cmd.exe knows no $HOME, ~ or backticks. By its
 * full path, because Windows looks for a bare name in the current folder, a project's, first.
 */
function wrapShell(env = process.env) {
  if (process.platform !== "win32" || !env.MSYSTEM) return true;
  const folders = (env.PATH ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));
  return folders.map((dir) => path.join(dir, "bash.exe")).find((file) => fs.existsSync(file)) ?? true;
}

async function main() {
  const raw = await readStdin();
  let data = null;
  try {
    data = recordRateLimits(raw);
  } catch {
    // fail open
  }
  const wrap = parseWrapArg(process.argv) || process.env.DODD_STATUSLINE_CHAIN || null;
  if (wrap) {
    try {
      const r = spawnSync(wrap, { env: wholeEnv(), input: raw, shell: wrapShell(), encoding: "utf8", timeout: 3000, windowsHide: true });
      if (r.stdout) process.stdout.write(r.stdout);
      return;
    } catch {
      // fall back to short status
    }
  }
  if (data) process.stdout.write(formatShortStatus(data));
}

if (isMainModule(import.meta.url)) {
  main().catch(() => {}).finally(() => (process.exitCode = 0));
}
