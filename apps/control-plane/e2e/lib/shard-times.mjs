#!/usr/bin/env node
// A new SECONDS table for shard.mjs, run by hand when the browser parts of CI have become uneven. No network and no login:
// save the logs of the four dashboard-e2e jobs of the last five green runs into one folder (*.log), then
//
//   node apps/control-plane/e2e/lib/shard-times.mjs <folder>
//
// It prints the table with the middle value of each spec file that is in e2e/specs now. A file no log names gets no
// figure (shard.mjs counts it as a middle one) and is named on stderr.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LINE = /\be2e: (\S+)\.spec\.mjs took (\d+) s\s*$/gm;

/** The middle value of each spec file over all the logs, in whole seconds, at least 1. */
export function middleTimes(logs) {
  const seen = new Map();
  for (const log of logs) {
    for (const [, name, seconds] of log.matchAll(LINE)) seen.set(name, [...(seen.get(name) ?? []), Number(seconds)]);
  }
  return new Map([...seen].map(([name, values]) => {
    const sorted = values.sort((a, b) => a - b);
    const half = (sorted.length - 1) / 2;
    return [name, Math.max(1, Math.round((sorted[Math.floor(half)] + sorted[Math.ceil(half)]) / 2))];
  }));
}

/** The source text of the table for these spec files, the longest first, and the files without a time. */
export function table(times, files) {
  const names = files.map((file) => file.replace(/\.spec\.mjs$/, ""));
  const rows = names.filter((name) => times.has(name)).sort((a, b) => times.get(b) - times.get(a) || a.localeCompare(b));
  return {
    text: ["export const SECONDS = {", ...rows.map((name) => `  "${name}": ${times.get(name)},`), "};"].join("\n"),
    missing: names.filter((name) => !times.has(name)).sort(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  const stop = (why) => { console.error(`shard-times: ${why}`); process.exit(2); };
  if (!folder || !fs.existsSync(folder)) stop("give the folder with the saved job logs (*.log)");
  const logs = fs.readdirSync(folder).filter((f) => f.endsWith(".log")).map((f) => fs.readFileSync(path.join(folder, f), "utf8"));
  const times = middleTimes(logs);
  if (!times.size) stop(`no "e2e: <file> took <n> s" line in the *.log files of ${folder}`);
  const specs = fs.readdirSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "specs")).filter((f) => f.endsWith(".spec.mjs"));
  const { text, missing } = table(times, specs);
  console.log(text);
  if (missing.length) console.error(`shard-times: no time for ${missing.join(", ")}`);
}
