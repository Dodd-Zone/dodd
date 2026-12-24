#!/usr/bin/env node
// The dashboard in every state of the redesign's acceptance list, with made-up data (docs/dashboard.md, "Every state of a page").
//
//   node apps/control-plane/e2e/lab.mjs list                         every row with its states: ready, or what it waits for
//   node apps/control-plane/e2e/lab.mjs check <rows> [<state>...]    is every state reached? No files. Two widths.
//   node apps/control-plane/e2e/lab.mjs pictures <rows> [<state>...] <row>/1920.png, <row>/state-<name>.png, <row>/state-<name>-390.png ...
//   node apps/control-plane/e2e/lab.mjs texts <rows> [<state>...]    every text in one file, texts.md
//   node apps/control-plane/e2e/lab.mjs open <row> [<state>]         serve it, print the address, wait for Ctrl-C
//
// <rows>: P16, or P05,P16, or all. Without a state: every state that is ready.
// --widths <n,n>   of 1920, 2560, 1280, 800, 390, 360. Pictures: all of them. Texts and check: 1920 and 390.
// --out <dir>      default apps/control-plane/screenshots/lab (git ignores it)
// --skip-build     reuse .next-e2e from an earlier run
// --browser <exe>  this Chrome or Edge
// --at-once <n>    states at the same time, default 2
// --part <n>/<of>  every <of>th of these states, beginning with the <n>th: together the parts are all of them
// Exit code 1: a state was not reached (there is no picture of it then; the others are written), or check found a page that writes or cuts
// something off.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import playwright from "playwright-core";
import { buildDashboardAsync, dashboardEnv, launchBrowser } from "../../../ops/scripts/lib/dashboard-harness.mjs";
import { APP, DIST, isAt, openState, SIZES, STEADY } from "./lab/open.mjs";
import { find, LAB } from "./lab/rows.mjs";
import { expectNotClipped } from "./lib/assertions.mjs";
import { collect, dataOf, report } from "./lab/texts.mjs";

const { values, positionals: [command, ...words] } = parseArgs({
  allowPositionals: true,
  options: { widths: { type: "string" }, out: { type: "string" }, browser: { type: "string" }, "skip-build": { type: "boolean", default: false }, "at-once": { type: "string", default: "2" }, part: { type: "string", default: "1/1" } },
});
const stop = (text) => { console.error(`lab: ${text}`); process.exit(2); };

if (command === "list") {
  console.log(["| Row | Page | States | Ready | Waits |", "|---|---|---|---|---|", ...LAB.map(({ row, name, step, page, states }) => {
    const all = Object.entries(states);
    const ready = all.filter(([, s]) => s.ready).map(([n]) => n);
    const rest = all.filter(([, s]) => !s.ready);
    return `| ${row} | ${name} | ${all.length} | ${ready.join(", ") || "none"} | ${page ? rest.map(([n, s]) => `${n}: ${s.why}`).join("; ") : `waits for its states (${step}): ${rest.map(([n]) => n).join(", ")}`} |`;
  })].join("\n"));
  process.exit(0);
}
if (!["check", "pictures", "texts", "open"].includes(command)) stop("say list, check, pictures, texts or open (the first lines of this file say how)");
let chosen;
try { chosen = find(words); } catch (e) { stop(e.message); }
const widths = (values.widths?.split(",") ?? (command === "pictures" ? Object.keys(SIZES) : ["1920", "390"])).map(Number);
const wrong = widths.filter((w) => !SIZES[w]);
if (wrong.length) stop(`no such width: ${wrong.join(", ")}. There are ${Object.keys(SIZES).join(", ")}`);
const [, part, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(values.part)?.map(Number) ?? [];
if (!(part <= parts)) stop(`--part ${values.part} is not <n>/<of>, for example 2/3`);
const asked = chosen.flatMap((row) => row.names.map((name) => ({ row, name, spec: row.states[name].spec, at: widths.filter((w) => isAt(row.page, row.states[name].spec, w)) })));
const nowhere = asked.filter((job) => !job.at.length);
if (nowhere.length) console.log(`lab: not at ${widths.join(", ")}px, so left out: ${nowhere.map((job) => `${job.row.row} ${job.name}`).join(", ")}`);
if (nowhere.length === asked.length) stop("none of these states is at these widths");
const jobs = asked.filter((job) => job.at.length).filter((_, i) => i % parts === part - 1);
if (!jobs.length) stop(`--part ${values.part} has no state: there are fewer than that`);
const out = path.resolve(values.out ?? path.join(APP, "screenshots", "lab"));

const tsconfig = path.join(APP, "tsconfig.json");
if (values["skip-build"] && !fs.existsSync(path.join(APP, DIST, "BUILD_ID"))) stop(`--skip-build needs an earlier build: ${DIST} has none`);
if (!values["skip-build"]) {
  console.log(`lab: building into ${DIST}`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-lab-build-"));
  const before = fs.readFileSync(tsconfig); // `next build` rewrites it
  const build = new AbortController();
  const tidy = () => {
    fs.writeFileSync(tsconfig, before);
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  const ends = Object.entries({ SIGINT: 130, SIGTERM: 143 }).map(([signal, code]) => [signal, () => { build.abort(); tidy(); process.exit(code); }]);
  for (const [signal, end] of ends) process.on(signal, end);
  fs.writeFileSync(path.join(home, "dodd.config.yaml"), "moduleRoots: []\n");
  try {
    await buildDashboardAsync({ app: APP, signal: build.signal, env: dashboardEnv({ home, dist: DIST, extra: { DODD_SKIP_BUILD_TYPECHECK: "1", DODD_EXAMPLE_PAGES: "1" } }) });
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  } finally {
    tidy();
    for (const [signal, end] of ends) process.off(signal, end);
  }
  if (process.exitCode) stop(`the build failed. Only one command at a time can build into ${DIST}: if another one does, wait for it, then use --skip-build`);
}

// Playwright would end this process on Ctrl-C itself, before the dashboards are stopped.
const browser = await launchBrowser(playwright, values.browser, { args: STEADY, handleSIGINT: false, handleSIGTERM: false });
const queue = [...jobs];
/** Also the ones that are still starting. */
const running = new Set();
let ended = false;
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(signal, async () => {
  ended = true;
  queue.length = 0;
  for (const state of running) await state.then((s) => s.close(), () => {});
  await browser.close();
  process.exit(code);
});
const use = async ({ row, name, spec }, body) => {
  const opening = openState(row, name, spec, browser);
  running.add(opening);
  try {
    const state = await opening;
    try { return await body(state); } finally { await state.close(); }
  } finally { running.delete(opening); }
};

if (command === "open") {
  if (jobs.length > 1 && words.length < 2) jobs.splice(1);
  await use(jobs[0], async ({ url }) => {
    console.log(`lab: ${jobs[0].row.row} ${jobs[0].name}: ${url}${jobs[0].spec.act || jobs[0].spec.before ? "\nlab: this state also needs steps in the browser (`act` or `before` in e2e/lab/states)" : ""}\nlab: Ctrl-C ends it`);
    await new Promise(() => {});
  });
}

const said = [];
const failed = [];
let faults = 0;
const one = async (job) => {
  const { row, name } = job;
  const from = performance.now();
  const files = [];
  const cut = [];
  const errors = new Set();
  /** What the page may not do, in no state: check says it, and the full check on GitHub fails for it. */
  const wrong = new Set();
  const fileOf = (width) => path.join(out, row.row, name === "default" ? `${width}.png` : `state-${name}${width === 1920 ? "" : `-${width}`}.png`);
  if (command === "pictures") for (const width of widths) fs.rmSync(fileOf(width), { force: true }); // an old picture must not pass for this one
  try {
    // A state that changes files while the page is open needs a workspace for each width.
    for (const some of job.spec.once ? job.at.map((w) => [w]) : [job.at]) await use(job, async (state) => {
      for (const width of some) {
        if (command === "pictures") {
          files.push([fileOf(width), await state.picture(width)]);
        } else {
          const page = await state.open(width);
          if (command === "check") {
            await expectNotClipped(page).catch((e) => wrong.add(`at ${width}px ${e.message}`));
            if (!job.spec.act) await page.waitForTimeout(500); // what it writes a moment later counts too; after an `act` nothing does
          }
          if (command === "texts") said.push({ row: row.row, name: row.name, state: name, texts: await collect(page), data: dataOf(state.kit.ws) });
          await page.context().close();
        }
      }
      if (command === "check") for (const name of state.written()) wrong.add(`opening it writes ${name}`);
      cut.push(...state.cut);
      for (const error of state.errors) errors.add(error);
    });
    if (wrong.size) faults++;
    console.log(`ok   ${row.row} ${name} (${Math.round(performance.now() - from)} ms)${cut.length ? `, the page goes on below its picture at ${cut.join(", ")}px` : ""}${errors.size ? `, with an error in the browser: ${[...errors].join("; ")}` : ""}${wrong.size ? `, but ${[...wrong].join("; ")}` : ""}`);
  } catch (e) {
    if (ended) return;
    failed.push(`${row.row} ${name}`);
    console.log(`FAIL ${e.message}`);
  }
  for (const [file, png] of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, png);
  }
};
await Promise.all(Array.from({ length: Math.max(1, Number(values["at-once"]) || 1) }, async () => { while (queue.length) await one(queue.shift()); }));
if (ended) await new Promise(() => {}); // the signal ends it
await browser.close();
if (command === "texts") {
  const order = (s) => jobs.findIndex((j) => j.row.row === s.row && j.name === s.state);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "texts.md"), report(said.sort((a, b) => order(a) - order(b)), failed));
}
if (faults) console.log(`lab: ${faults} of them write or cut something off, their lines say what`);
console.log(`lab: ${jobs.length - failed.length} of ${jobs.length} states reached${command === "check" ? "" : `, files in ${out}`}`);
process.exit(failed.length || faults ? 1 : 0);
