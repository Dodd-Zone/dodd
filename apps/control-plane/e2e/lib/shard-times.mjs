#!/usr/bin/env node
// A new SECONDS table for shard.mjs, run by hand when the browser parts of CI have become uneven. No network and no login:
// save the logs of all the dashboard-e2e jobs of the last five green runs into one folder (*.log), then
//
//   node apps/control-plane/e2e/lib/shard-times.mjs <folder>
//
// It prints the table with the middle value of each spec file that is in e2e/specs now, and of each of its pieces where it ran in pieces
// (as many as in most of the logs). A file no log names gets no figure (shard.mjs counts it as a middle one) and is named on stderr.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LINE = /\be2e: (\S+)\.spec\.mjs(?:#(\d+)\/(\d+))? took (\d+) s\s*$/gm;

const middle = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = (sorted.length - 1) / 2;
  return Math.max(1, Math.round((sorted[Math.floor(half)] + sorted[Math.ceil(half)]) / 2));
};

/** The middle value of each spec file over all the logs, in whole seconds, at least 1; a list of them for a file in pieces. */
export function middleTimes(logs) {
  const seen = new Map(); // file name → number of pieces → the seconds of each piece
  for (const log of logs) {
    for (const [, name, piece = "1", pieces = "1", seconds] of log.matchAll(LINE)) {
      const ways = seen.get(name) ?? seen.set(name, new Map()).get(name);
      const all = ways.get(pieces) ?? ways.set(pieces, Array.from({ length: Number(pieces) }, () => [])).get(pieces);
      all[Number(piece) - 1]?.push(Number(seconds));
    }
  }
  const times = new Map();
  for (const [name, ways] of seen) {
    // Only a way with a time for every piece; of several (the table was changed between the runs) the one seen most often, then the last.
    const whole = [...ways.values()].filter((all) => all.every((values) => values.length)).sort((a, b) => a[0].length - b[0].length).at(-1);
    if (whole) times.set(name, whole.length > 1 ? whole.map(middle) : middle(whole[0]));
  }
  return times;
}

/** The source text of the table for these spec files, the longest first, and the files without a time. */
export function table(times, files) {
  const names = files.map((file) => file.replace(/\.spec\.mjs$/, ""));
  const all = (name) => [times.get(name)].flat().reduce((a, b) => a + b, 0);
  const rows = names.filter((name) => times.has(name)).sort((a, b) => all(b) - all(a) || a.localeCompare(b));
  const figure = (name) => (Array.isArray(times.get(name)) ? `[${times.get(name).join(", ")}]` : times.get(name));
  return {
    text: ["export const SECONDS = {", ...rows.map((name) => `  "${name}": ${figure(name)},`), "};"].join("\n"),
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
