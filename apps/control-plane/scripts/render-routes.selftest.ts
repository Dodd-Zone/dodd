// @selftest react-server
// /api/items/render and /api/reports/render serve Markdown only, and only from inside
// the content and code roots (follow-up to S-01 in the security review). Other
// extensions are refused with 400 before the file is read; traversal and links that
// lead out of the tree get 403.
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
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-render-"));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-render-out-"));
fs.mkdirSync(path.join(ws, "content", "missions", "m1"), { recursive: true });
fs.mkdirSync(path.join(ws, "content", "ops-runs", "job", "2026-11"), { recursive: true });
fs.writeFileSync(path.join(ws, "content", "missions", "m1", "README.md"), "---\ntitle: T\n---\n# Hello\n");
fs.writeFileSync(path.join(ws, "content", "missions", "m1", "secret.json"), '{"k":"v"}');
fs.writeFileSync(path.join(ws, "content", "missions", "m1", "notes.MD"), "# Upper\n");
fs.writeFileSync(path.join(ws, "content", "ops-runs", "job", "2026-11", "r.md"), "# Run\n");
fs.writeFileSync(path.join(ws, "content", "ops-runs", "job", "2026-11", "r.log"), "log");
fs.writeFileSync(path.join(outside, "leak.md"), "# Leak\n");
fs.writeFileSync(path.join(outside, "leak.txt"), "leak");
process.env.DODD_HOME = ws;

async function main() {
const { GET: itemsGet } = await import("../app/api/items/render/route");
const { GET: reportsGet } = await import("../app/api/reports/render/route");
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

const call = async (get: (r: Request) => Promise<Response>, route: string, id: string) => {
  const res = await get(new Request(`http://127.0.0.1/api/${route}/render?id=${encodeURIComponent(id)}`));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

// A link that leads out of the tree (a junction works on Windows without privileges).
let linked = false;
try {
  fs.symlinkSync(outside, path.join(ws, "content", "missions", "m1", "link"), "junction");
  linked = true;
} catch {
  /* cannot create links here: the link checks are skipped and said so */
}

let r = await call(itemsGet, "items", "missions/m1/README.md");
check("items: a .md item renders", r.status === 200 && String(r.body.html).includes("Hello"), JSON.stringify(r));
r = await call(itemsGet, "items", "missions/m1/notes.MD");
check("items: the extension check ignores case", r.status === 200, String(r.status));
r = await call(itemsGet, "items", "missions/m1/secret.json");
check("items: a .json file is refused with 400", r.status === 400, String(r.status));
r = await call(itemsGet, "items", "package.json");
check("items: package.json under the code root is refused with 400", r.status === 400, String(r.status));
r = await call(itemsGet, "items", "apps/control-plane/middleware.ts");
check("items: a source file is refused with 400", r.status === 400, String(r.status));
r = await call(itemsGet, "items", "missions/m1/README.md.bak");
check("items: a lookalike extension is refused with 400", r.status === 400, String(r.status));
r = await call(itemsGet, "items", "missions/m1/nope.md");
check("items: a missing .md is 404", r.status === 404, String(r.status));
r = await call(itemsGet, "items", "../../../etc/passwd");
check("items: traversal is refused (403)", r.status === 403, String(r.status));
r = await call(itemsGet, "items", `missions/../../${path.basename(outside)}/leak.md`);
check("items: traversal to a .md outside is refused (403)", r.status === 403, String(r.status));
r = await call(itemsGet, "items", path.join(outside, "leak.md"));
check("items: an absolute .md path outside is refused", r.status === 403 || r.status === 404, String(r.status));
r = await call(itemsGet, "items", "");
check("items: no id is 400", r.status === 400, String(r.status));
if (linked) {
  r = await call(itemsGet, "items", "missions/m1/link/leak.md");
  check("items: a link leading out of the tree is refused (403)", r.status === 403, String(r.status));
  r = await call(itemsGet, "items", "missions/m1/link/leak.txt");
  check("items: a non-.md file through a link is refused", r.status === 400, String(r.status));
} else console.log("SKIP link checks: could not create a junction here");

r = await call(reportsGet, "reports", "job/2026-11/r.md");
check("reports: a .md report renders", r.status === 200 && String(r.body.html).includes("Run"), JSON.stringify(r));
r = await call(reportsGet, "reports", "job/2026-11/r.log");
check("reports: a .log file is refused with 400", r.status === 400, String(r.status));
r = await call(reportsGet, "reports", "../missions/m1/secret.json");
check("reports: traversal is refused (403)", r.status === 403, String(r.status));
for (const id of [".", "job/.."]) {
  r = await call(reportsGet, "reports", id);
  check(`reports: the folder of the reports itself ("${id}") is no report (400)`, r.status === 400, String(r.status));
  const marked = await readPost(new Request("http://127.0.0.1/api/reports/read", { method: "POST", body: JSON.stringify({ id }) }));
  const { error } = (await marked.json()) as { error?: string };
  check(`reports/read: nor can it be marked, as render answers ("${id}")`, marked.status === 400 && error === "only .md files can be rendered", `${marked.status} ${error}`);
}
r = await call(reportsGet, "reports", "job/2026-11/missing.md");
check("reports: a missing .md is 404", r.status === 404, String(r.status));
if (linked) {
  fs.symlinkSync(outside, path.join(ws, "content", "ops-runs", "job", "link"), "junction");
  r = await call(reportsGet, "reports", "job/link/leak.md");
  check("reports: a link leading out of ops-runs is refused (403)", r.status === 403, String(r.status));
}

// "Mark as read" changes what render would show, and answers like render for everything else.
const mark = async (id: string, reviewed: boolean) => {
  const res = await readPost(new Request("http://127.0.0.1/api/reports/read", { method: "POST", body: JSON.stringify({ id, reviewed }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const report = path.join(ws, "content", "ops-runs", "job", "2026-11", "r.md");
r = await mark("job/2026-11/r.md", true);
check("read: a .md report is marked", r.status === 200 && r.body.reviewed === true && fs.readFileSync(report, "utf8").includes("reviewed: true"), JSON.stringify(r));
r = await mark("job/2026-11/r.md", false);
check("read: and unmarked", r.status === 200 && r.body.reviewed === false && fs.readFileSync(report, "utf8").includes("reviewed: false"), JSON.stringify(r));

const json = path.join(ws, "content", "ops-runs", "job", "2026-11", "data.json");
fs.writeFileSync(json, '{"k":"v"}\n');
const refused: [name: string, id: string, file: string, status: number][] = [
  ["a .json file", "job/2026-11/data.json", json, 400],
  ["a path outside", "../missions/m1/README.md", path.join(ws, "content", "missions", "m1", "README.md"), 403],
  ["a missing report", "job/2026-11/missing.md", path.join(ws, "content", "ops-runs", "job", "2026-11", "missing.md"), 404],
  ...(linked ? [["a file behind a link that leads out", "job/link/leak.md", path.join(outside, "leak.md"), 403] as [string, string, string, number]] : []),
];
for (const [name, id, file, status] of refused) {
  const bytes = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null);
  for (const reviewed of [true, false]) {
    const before = bytes();
    r = await mark(id, reviewed);
    const rendered = await call(reportsGet, "reports", id);
    check(`read: ${name} is not ${reviewed ? "marked" : "unmarked"} (${status}, as render answers)`,
      r.status === status && rendered.status === status && r.body.error === rendered.body.error && bytes() === before, JSON.stringify({ read: r, render: rendered, changed: bytes() !== before }));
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
