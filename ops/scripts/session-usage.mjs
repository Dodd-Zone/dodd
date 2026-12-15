#!/usr/bin/env node
// dodd session usage: token use per Claude Code session of a workspace, read from
// the transcripts Claude Code keeps (<claude config>/projects/<key>/*.jsonl).
//
//   node ops/scripts/session-usage.mjs [--ws <workspace>] [--days 14] [--session <id>] [--top 15] [--json]
//
// Per session: API calls (one per assistant message id), input, cache-write,
// cache-read and output tokens, the Stop-hook continuations (turns a Stop hook
// blocked and so added), and a weighted total in input-token equivalents:
// uncached input 1, cache write 1.25 (5 min) or 2 (1 h), cache read 0.1, output 5.
// Those are the ratios of Anthropic's list prices; they compare sessions and
// sources, they are not a bill. Subagent transcripts are not included.
//
// Read-only. The workspace is --ws, else DODD_HOME.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectKey } from "../../packages/lessons/src/memory.mjs";
import { isMainModule } from "../../packages/core-lib/src/is-main.mjs";

const W = { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 };

export function readTranscript(file) {
  const seen = new Set();
  const s = { session: path.basename(file, ".jsonl"), calls: 0, input: 0, write: 0, write1h: 0, read: 0, output: 0, stopBlocks: 0, first: null, last: null, model: null };
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.timestamp) {
      s.first ??= e.timestamp;
      s.last = e.timestamp;
    }
    if (e.type === "user" && /Stop hook (feedback|blocking error)/.test(JSON.stringify(e.message ?? ""))) s.stopBlocks++;
    const u = e.type === "assistant" ? e.message?.usage : null;
    if (!u) continue;
    const id = e.message.id ?? e.requestId ?? e.uuid;
    if (seen.has(id)) continue;
    seen.add(id);
    s.calls++;
    s.model = e.message.model ?? s.model;
    s.input += u.input_tokens ?? 0;
    s.output += u.output_tokens ?? 0;
    s.read += u.cache_read_input_tokens ?? 0;
    const w = u.cache_creation_input_tokens ?? 0;
    const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    s.write += w;
    s.write1h += w1h;
  }
  s.weighted = Math.round(s.input * W.input + (s.write - s.write1h) * W.write5m + s.write1h * W.write1h + s.read * W.read + s.output * W.output);
  // A Stop-hook continuation resends the context once: about the session's mean cache read per call.
  s.stopCost = s.calls ? Math.round(s.stopBlocks * (s.read / s.calls) * W.read) : 0;
  return s;
}

export function transcriptsDir(ws, env = process.env) {
  const base = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), ".claude");
  return path.join(base, "projects", projectKey(ws));
}

function main() {
  const argv = process.argv.slice(2);
  const opt = (n) => {
    const i = argv.indexOf(n);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const ws = opt("--ws") || process.env.DODD_HOME;
  if (!ws) {
    console.error("session-usage: pass --ws <workspace> (or set DODD_HOME)");
    process.exit(2);
  }
  const days = Number(opt("--days") ?? 14);
  const top = Number(opt("--top") ?? 15);
  const only = opt("--session");
  const dir = transcriptsDir(path.resolve(ws));
  if (!fs.existsSync(dir)) {
    console.error(`session-usage: no transcripts at ${dir}`);
    process.exit(1);
  }
  const since = Date.now() - days * 864e5;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl") && (!only || f.startsWith(only)))
    .map((f) => path.join(dir, f))
    .filter((f) => only || fs.statSync(f).mtimeMs >= since);
  const rows = files.map(readTranscript).filter((r) => r.calls > 0).sort((a, b) => b.weighted - a.weighted);
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const total = { sessions: rows.length, calls: sum("calls"), input: sum("input"), write: sum("write"), read: sum("read"), output: sum("output"), weighted: sum("weighted"), stopBlocks: sum("stopBlocks"), stopCost: sum("stopCost") };
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ dir, days, total, sessions: rows }, null, 2));
    return;
  }
  const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n));
  console.log(`session usage: ${rows.length} session(s) in the last ${days} day(s), ${dir}`);
  console.log("session    calls  input  c-write  c-read  output  weighted  stop-blocks");
  for (const r of rows.slice(0, top)) {
    console.log(`${r.session.slice(0, 8)}  ${String(r.calls).padStart(6)}  ${k(r.input).padStart(5)}  ${k(r.write).padStart(7)}  ${k(r.read).padStart(6)}  ${k(r.output).padStart(6)}  ${k(r.weighted).padStart(8)}  ${String(r.stopBlocks).padStart(11)}`);
  }
  console.log(`total: ${total.calls} calls, weighted ${k(total.weighted)} input-token equivalents; cache read ${k(total.read)}, cache write ${k(total.write)}, output ${k(total.output)}`);
  const share = total.weighted ? ((100 * total.stopCost) / total.weighted).toFixed(1) : "0";
  console.log(`Stop-hook continuations: ${total.stopBlocks}, about ${k(total.stopCost)} weighted (${share}%) in context resends alone`);
}

if (isMainModule(import.meta.url)) main();
