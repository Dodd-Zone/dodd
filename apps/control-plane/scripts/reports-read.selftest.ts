// @selftest react-server
// POST /api/reports/read marks Markdown only, and only inside the folder of the reports: another extension is refused with 400,
// traversal and links that lead out of the tree get 403. POST /api/jobs/pause with a config that can't be read.
//
//   pnpm --filter @dodd/control-plane selftest

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

// A throwaway workspace; set before the routes load, since config reads DODD_HOME at import.
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-reports-read-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-reports-read-out-"));
fs.mkdirSync(path.join(ws, "content", "missions", "m1"), { recursive: true });
fs.mkdirSync(path.join(ws, "content", "ops-runs", "job", "2026-11"), { recursive: true });
fs.writeFileSync(path.join(ws, "content", "missions", "m1", "README.md"), "---\ntitle: T\n---\n# Hello\n");
fs.writeFileSync(path.join(ws, "content", "ops-runs", "job", "2026-11", "r.md"), "# Run\n");
fs.writeFileSync(path.join(outside, "leak.md"), "# Leak\n");
process.env.DODD_HOME = ws;

async function main() {
const { POST: readPost } = await import("../app/api/reports/read/route");
const { POST: pausePost } = await import("../app/api/jobs/pause/route");
const { getJobsService } = await import("../lib/jobs");

const config = path.join(ws, "dodd.config.yaml");
fs.writeFileSync(config, "scheduler: [\n");
const localErrors: unknown[][] = [];
const originalError = console.error;
console.error = (...args) => { localErrors.push(args); };
try {
  const response = await pausePost(new Request("http://127.0.0.1/api/jobs/pause", {
    method: "POST",
    body: JSON.stringify({ paused: true }),
  }));
  const said = String((await response.json()).error);
  check("jobs/pause: malformed workspace config says what to do, without a path",
    response.status === 400 && said.startsWith("dodd.config.yaml is not changed, because it can't be used. Correct it first.") && !said.includes(ws), said);
  check("jobs/pause: config error with the path stays in the local log",
    localErrors.some((args) => args.some((value) => String(value).includes(config))));
} finally {
  console.error = originalError;
  getJobsService().close();
  fs.unlinkSync(config);
}

// A link that leads out of the tree (a junction works on Windows without privileges).
let linked = false;
try {
  fs.symlinkSync(outside, path.join(ws, "content", "ops-runs", "job", "link"), "junction");
  linked = true;
} catch {
  console.log("SKIP link check: could not create a junction here");
}

// "Mark as read" changes only a Markdown report inside the folder of the reports.
const mark = async (id: string, reviewed: boolean) => {
  const res = await readPost(new Request("http://127.0.0.1/api/reports/read", { method: "POST", body: JSON.stringify({ id, reviewed }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const report = path.join(ws, "content", "ops-runs", "job", "2026-11", "r.md");
const upper = path.join(ws, "content", "ops-runs", "job", "2026-11", "upper.MD");
fs.writeFileSync(upper, "# Upper\n");
let r = await mark("job/2026-11/r.md", true);
check("read: a .md report is marked", r.status === 200 && r.body.reviewed === true && fs.readFileSync(report, "utf8").includes("reviewed: true"), JSON.stringify(r));
r = await mark("job/2026-11/upper.MD", true);
check("read: a .MD report is marked", r.status === 200 && r.body.reviewed === true && fs.readFileSync(upper, "utf8").includes("reviewed: true"), JSON.stringify(r));
r = await mark("job/2026-11/r.md", false);
check("read: and unmarked", r.status === 200 && r.body.reviewed === false && fs.readFileSync(report, "utf8").includes("reviewed: false"), JSON.stringify(r));

const json = path.join(ws, "content", "ops-runs", "job", "2026-11", "data.json");
fs.writeFileSync(json, '{"k":"v"}\n');
const lookalike = path.join(ws, "content", "ops-runs", "job", "2026-11", "r.md.bak");
fs.writeFileSync(lookalike, "# Not Markdown by extension\n");
const refused: [name: string, id: string, file: string, status: number][] = [
  ["a .json file", "job/2026-11/data.json", json, 400],
  ["a lookalike extension", "job/2026-11/r.md.bak", lookalike, 400],
  ["a path outside", "../missions/m1/README.md", path.join(ws, "content", "missions", "m1", "README.md"), 403],
  // 403 and not 404: the answer does not say which files exist outside.
  ["a path outside with no file", "../missions/m1/missing.md", path.join(ws, "content", "missions", "m1", "missing.md"), 403],
  ...[".", "job/.."].map((id): [string, string, string, number] => [`the folder of the reports itself ("${id}")`, id, report, 400]),
  ["a missing report", "job/2026-11/missing.md", path.join(ws, "content", "ops-runs", "job", "2026-11", "missing.md"), 404],
  ...(linked ? [["a file behind a link that leads out", "job/link/leak.md", path.join(outside, "leak.md"), 403] as [string, string, string, number]] : []),
];
for (const [name, id, file, status] of refused) {
  const bytes = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
  for (const reviewed of [true, false]) {
    const before = bytes();
    r = await mark(id, reviewed);
    check(`read: ${name} is not ${reviewed ? "marked" : "unmarked"} (${status})`, r.status === status && bytes() === before, JSON.stringify({ read: r, changed: bytes() !== before }));
  }
}

fs.rmSync(ws, { recursive: true, force: true });
fs.rmSync(outside, { recursive: true, force: true });
console.log(`\n${pass}/${total} checks passed`);
process.exit(pass === total ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
