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
import { spawnSync } from "node:child_process";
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

export function formatShortStatus(data, home = os.homedir()) {
  const model = data?.model?.display_name || data?.model?.id || "Claude";
  let cwd = String(data?.workspace?.current_dir || data?.cwd || "");
  if (cwd && home && cwd.startsWith(home)) cwd = "~" + cwd.slice(home.length);
  const parts = [model, cwd].filter(Boolean);
  const ctx = data?.context_window?.used_percentage;
  if (typeof ctx === "number" && Number.isFinite(ctx)) parts.push(`ctx:${Math.round(ctx)}%`);
  const fh = data?.rate_limits?.five_hour?.used_percentage;
  if (typeof fh === "number" && Number.isFinite(fh)) parts.push(`5h:${Math.round(fh)}%`);
  const sd = data?.rate_limits?.seven_day?.used_percentage;
  if (typeof sd === "number" && Number.isFinite(sd)) parts.push(`7d:${Math.round(sd)}%`);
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
      const r = spawnSync(wrap, { input: raw, shell: true, encoding: "utf8", timeout: 3000, windowsHide: true });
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
