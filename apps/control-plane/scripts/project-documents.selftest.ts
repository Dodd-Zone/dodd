// @selftest react-server
// Project documents and the bridge route (gh-contract 4.3, tests V2-V7, U3, U4), through the
// real route handlers on a temp workspace: mounts refuse links and paths outside the
// project; a report's own scripts match no hash; the policy is in the response headers with
// `sandbox`; an app is served from the approved objects only; the action route takes its
// authority from the grant store on every call and needs the page's own request; an outward
// action needs the confirm digest. The browser half (Z1-Z5) is project-isolation.acceptance.
//
//   node --conditions=react-server --import tsx scripts/project-documents.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-documents-")));
process.env.DODD_HOME = workspace;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;
const HOST = "127.0.0.1:39182";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const put = (rel: string, text: string) => { const f = path.join(workspace, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const link = (target: string, at: string) => fs.symlinkSync(path.join(workspace, target), path.join(workspace, at), process.platform === "win32" ? "junction" : "dir");
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };
const hashOf = (js: string) => `sha256-${createHash("sha256").update(js, "utf8").digest("base64")}`;

async function main() {
  put("dodd.config.yaml", "{}\n");
  put(".gitignore", "/.dodd/\n**/_local/\n");
  put("content/projects/atlas/project.yaml", [
    "version: 1", "key: ATLAS", "name: Atlas", "branding: { accent: '#3d8bfd' }",
    "ui:", "  nav:", "    - { id: weekly, label: Weekly report, path: reports/weekly.html }",
    "    - { id: settings, label: Shadow, path: reports/weekly.html }",
    "    - { id: linked, label: Linked, path: elsewhere/page.html }",
    "    - { id: gone, label: Gone, path: reports/missing.html }", "",
  ].join("\n"));
  put("content/projects/atlas/reports/weekly.html", [
    "<h1>Weekly</h1><script>window.ran = true</script><img src=x onerror=\"parent.postMessage('x','*')\">",
    "<a href=\"javascript:alert(1)\">j</a><meta http-equiv=\"refresh\" content=\"0;url=https://example.test/\"><base href=\"https://example.test/\">",
    "<form action=\"/api/lessons\" method=\"post\"><button>go</button></form><p>[[/tasks?task=T-0001|Task]]</p>", "",
  ].join("\n"));
  put("content/projects/atlas/views/board.html", "<h2>Board</h2>\n");
  put("content/projects/atlas/big.html", "x".repeat(1024 * 1024 + 1));
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit\n");
  put("content/projects/orbit/secret.html", "<p>ORBIT_ONLY</p>\n");
  link("content/projects/orbit", "content/projects/atlas/elsewhere");
  put("content/projects/atlas/app/view.yaml", "schema: dodd.view/1\nlabel: Atlas app\nentry: index.html\nscripts: [app.js]\nactions: [task.get, knowledge.propose, project.trigger]\ntriggers: { deploy: { schema: { type: object, properties: {}, additionalProperties: false } } }\n");
  put("content/projects/atlas/app/index.html", "<p>Approved body</p>\n");
  put("content/projects/atlas/app/app.js", "window.approvedScript = 1;\n");
  put("content/projects/atlas/README.md", "# Atlas\nGuide.\n");
  put("project-context.yaml", "version: 1\nsources:\n  - {id: atlas-guide, path: projects/atlas/README.md, owner: ATLAS}\n");
  put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: { deploy: { kind: "trigger", url: "https://example.test/hooks/deploy?k=1", projects: ["ATLAS"], effect: "Starts the staging deploy" } } } }));

  const { readProjectDocuments } = await import("@dodd/core-lib/project-identity");
  const documents = await import("../lib/project-documents");
  const activation = await import("@dodd/activation");
  const views = await import("@dodd/project-context/project-views");
  const { kitAssets } = await import("@dodd/view-kit");
  const { GET } = await import("../app/api/projects/[key]/documents/[tab]/route");
  const { POST } = await import("../app/api/projects/[key]/app/actions/route");
  const { bridgeMessage, foldsGate, navigationTarget } = await import("../lib/project-bridge");
  const record = () => readProjectDocuments(workspace).canonical.find((r) => r.manifest.key === "ATLAS")!;
  const doc = (tab: string, query = "") => GET(new Request(`http://${HOST}/api/projects/ATLAS/documents/${tab}${query}`), { params: Promise.resolve({ key: "ATLAS", tab }) });
  const act = (body: unknown, headers: Record<string, string> = BROWSER) => POST(new Request(`http://${HOST}/api/projects/ATLAS/app/actions`, { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ key: "ATLAS" }) });

  await check("V2 mounts: nav order, then other .html by name; a reserved id, a link, a missing or oversized file is never shown, never falls through", () => {
    const { mounts, refused } = documents.projectMounts(workspace, record());
    assert.deepEqual(mounts.map((m) => [m.id, m.state]), [["weekly", "ok"], ["linked", "unavailable"], ["gone", "unavailable"], ["big", "unavailable"], ["views-board", "ok"]]);
    assert.deepEqual(refused, [{ id: "settings", path: "reports/weekly.html", reason: "reserved tab id" }]);
    assert.match(mounts.find((m) => m.id === "linked")!.reason!, /link/);
    assert.match(mounts.find((m) => m.id === "big")!.reason!, /1 MB/);
    assert.equal(mounts[0].provenance!.bytes, fs.statSync(path.join(workspace, "content/projects/atlas/reports/weekly.html")).size);
  });

  await check("V3 V5 a report's document carries the policy in its headers, with sandbox, and only the kit's hash", async () => {
    const r = await doc("weekly");
    assert.equal(r.status, 200);
    const csp = r.headers.get("content-security-policy")!;
    assert.match(csp, /^sandbox allow-scripts; default-src 'none'; script-src '[^']+'; style-src 'unsafe-inline';/);
    assert.equal(csp.match(/'sha256-/g)!.length, 1);
    assert(csp.includes(`'${kitAssets().jsHash}'`));
    for (const d of ["connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-src 'none'", "worker-src 'none'", "frame-ancestors 'self'"]) assert(csp.includes(d), d);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(r.headers.get("cache-control"), "no-store");
    const html = await r.text();
    assert(!csp.includes(hashOf("window.ran = true")), "the file's own script has no hash");
    assert(html.includes("<x-meta http-equiv") && html.includes("<x-base href") && !/<meta http-equiv/i.test(html), "meta refresh and base are inert");
    assert(html.includes('data-dodd-mode="report"') && html.includes("--project-accent:#3d8bfd"));
    assert.equal((await doc("linked")).status, 409, "an unavailable tab is refused, not another file");
    const read = documents.reportDocument(workspace, record(), "weekly");
    assert(read.ok && read.html === html);
    assert.equal((await doc("weekly", `?v=${read.stamp}`)).status, 200);
    const other = await doc("weekly", `?v=${"0".repeat(64)}`);
    assert.equal(other.status, 409, "another version than the page speaks of is refused");
    assert(other.headers.get("content-security-policy")!.includes("script-src 'none'"));
    assert(!(await (await doc("linked")).text()).includes("ORBIT_ONLY"));
    assert.equal((await doc("nope")).status, 404);
  });

  await check("project markup cannot refresh or re-point its frame: every <meta> and <base> is inert, in any spelling", () => {
    for (const markup of ['<META HTTP-EQUIV="refresh" content="0;url=https://example.test/">', '<meta/http-equiv=refresh content=0;url=https://example.test/>',
      '<me<meta>ta http-equiv=refresh content="0;url=https://example.test/">', '<svg><meta http-equiv="refresh" content="0"></svg>', '<BaSe href="https://example.test/">', '</meta><meta\thttp-equiv=refresh>']) {
      const { html } = documents.buildDocument({ markup, mode: "report", title: "t" });
      const body = html.slice(html.indexOf("<main>"), html.indexOf("</main>"));
      assert(!/<\s*(meta|base)[\s/>]/i.test(body), markup);
    }
    // A frame in it is a document without the kit: it is shown and takes no press.
    for (const [markup, shown] of [["<iframe srcdoc='x'></iframe>", "<iframe inert srcdoc='x'></iframe>"], ["<IFRAME/srcdoc=x>", "<IFRAME inert/srcdoc=x>"], ["<iframe\nsrcdoc=x>", "<iframe inert\nsrcdoc=x>"], ["<iframe>", "<iframe inert>"], ["<iframes>", "<iframes>"]]) {
      for (const mode of ["report", "app"] as const) assert(documents.buildDocument({ markup, mode, title: "t" }).html.includes(`<main>${shown}</main>`), markup);
    }
    // The mode is the server's: a report's own <html> attribute does not change the root the host built.
    const { html } = documents.buildDocument({ markup: '<html data-dodd-mode="app"><p>x</p>', mode: "report", title: "t" });
    assert(html.startsWith('<!doctype html>\n<html lang="en" data-dodd-mode="report">'));
  });

  await check("a mount path with a backslash, a colon, a dot segment or a link is refused by the one path rule", async () => {
    const { projectPath, ProjectFileError } = await import("@dodd/project-context/project-files");
    const dir = path.join(workspace, "content/projects/atlas");
    for (const bad of ["reports\\weekly.html", "C:/x.html", "reports/../project.yaml", "./reports/weekly.html", "/abs.html", "elsewhere/secret.html"]) {
      assert.throws(() => projectPath(dir, bad), (e) => e instanceof ProjectFileError, bad);
    }
  });

  await check("another project's invalid project.yaml does not block this project's documents; its own shows an error state, not JSON", async () => {
    const orbitManifest = path.join(workspace, "content/projects/orbit/project.yaml");
    const saved = fs.readFileSync(orbitManifest, "utf8");
    fs.writeFileSync(orbitManifest, "version: 1\nkey: ORBIT\nname: [unclosed\n");
    try {
      const ok = await doc("weekly");
      assert.equal(ok.status, 200, "ATLAS still opens");
      const { projectFolder } = await import("@dodd/project-context/project-files");
      assert.ok(projectFolder(workspace, "ATLAS"), "ATLAS's folder still resolves for widgets and saves");
      const orbit = await GET(new Request(`http://${HOST}/api/projects/ORBIT/documents/secret`), { params: Promise.resolve({ key: "ORBIT", tab: "secret" }) });
      assert.equal(orbit.status, 409);
      assert.match(orbit.headers.get("content-type")!, /^text\/html/);
      const csp = orbit.headers.get("content-security-policy")!;
      assert(csp.startsWith("sandbox allow-scripts;") && csp.includes("script-src 'none'"), csp);
      const html = await orbit.text();
      assert(html.includes("data-error") && html.includes("project.yaml of ORBIT cannot be read") && !html.trim().startsWith("{"), html.slice(0, 200));
      const missing = await GET(new Request(`http://${HOST}/api/projects/NOPE/documents/x`), { params: Promise.resolve({ key: "NOPE", tab: "x" }) });
      assert.equal(missing.status, 404);
      assert.match(await missing.text(), /There is no project NOPE/);
    } finally { fs.writeFileSync(orbitManifest, saved); }
  });

  await check("V7 a kit stylesheet is appended; one that is too large or loads a file is ignored with a notice", async () => {
    put("content/_kit/dodd-kit.css", "main { --kit-mark: 1; }\n");
    assert((await (await doc("weekly")).text()).includes("--kit-mark: 1"));
    put("content/_kit/dodd-kit.css", "@import 'https://example.test/x.css';\n");
    assert.match(documents.kitOverride(workspace).notice!, /load a file/);
    assert(!(await (await doc("weekly")).text()).includes("example.test/x.css"));
    put("content/_kit/dodd-kit.css", "main{}".repeat(12000));
    assert.match(documents.kitOverride(workspace).notice!, /64 KB/);
    put("content/_kit/dodd-kit.css", "main { background: url(https://example.test/p.png) }\n");
    assert.match(documents.kitOverride(workspace).notice!, /load a file/);
    fs.rmSync(path.join(workspace, "content/_kit"), { recursive: true });
  });

  await check("V6 the app is served only at the approved digest; a working change is never served", async () => {
    assert.equal((await doc("app", "?rev=" + "0".repeat(64))).status, 409, "no activation state");
    activation.approveCurrentGroups(workspace, { expected: {} });
    const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:ATLAS/app")!;
    activation.approveGroup(workspace, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: null });
    const app = views.approvedApp(workspace, "ATLAS") as { status: "ok"; digest: string };
    put("content/projects/atlas/app/index.html", "<p>UNAPPROVED body</p>\n");
    put("content/projects/atlas/app/app.js", "window.unapproved = 1;\n");
    assert.equal((await doc("app", "?rev=" + "0".repeat(64))).status, 409);
    assert.equal((await doc("app")).status, 409);
    const r = await doc("app", `?rev=${app.digest}`);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert(html.includes("Approved body") && !html.includes("UNAPPROVED") && html.includes("window.approvedScript = 1;") && !html.includes("unapproved = 1"));
    const csp = r.headers.get("content-security-policy")!;
    assert(csp.includes(`'${hashOf("window.approvedScript = 1;\n")}'`) && csp.startsWith("sandbox allow-scripts;"));
    assert(html.includes('data-dodd-mode="app"'));
  });

  const artifact = () => (views.approvedApp(workspace, "ATLAS") as { artifact: unknown }).artifact;
  await check("V4 the bridge drops forged confirmations, other routes, oversized and unknown messages", () => {
    assert.deepEqual(bridgeMessage({ dodd: "view/1", id: "1", type: "action", action: "task.get", input: { id: "T-1" }, confirm: "f".repeat(64), url: "/api/lessons", method: "DELETE" }),
      { id: "1", type: "action", action: "task.get", input: { id: "T-1" } });
    for (const bad of [null, "x", { dodd: "view/2", id: "1", type: "ready" }, { dodd: "view/1", id: "1", type: "fetch", url: "/api/lessons" }, { dodd: "view/1", type: "ready" }, { dodd: "view/1", id: "1", type: "action", action: "x".repeat(65) }]) assert.equal(bridgeMessage(bad), null, JSON.stringify(bad));
    for (const ok of ["/projects/ATLAS?tab=weekly", "/tasks?task=T-0001", "/missions", "/roadmaps/v052", "/library?tab=lessons", "/review"]) assert.equal(navigationTarget(ok)?.kind, "dashboard", ok);
    for (const approval of ["/review/activation?group=x", "/review?tab=history", "/review/updates?project=ATLAS&proposalId=x", "/library/lessons?tab=pending", "/review/lessons?lesson=x", "/projects/ATLAS?tab=access", "/projects/BOREAL?tab=access", "/projects/ATLAS?tab=settings", "/projects/ATLAS?tab=configuration"]) assert.equal(navigationTarget(approval), null, approval);
    for (const bad of ["/api/lessons", "javascript:alert(1)", "//evil.test", "/projects/ATLAS?tab=access&x=1", "http://example.test/", `https://u:${"p"}@example.test/`, "/settings"]) assert.notEqual(navigationTarget(bad)?.kind, "dashboard", bad);
    for (const fills of [true, "yes"]) assert.deepEqual(bridgeMessage({ dodd: "view/1", id: "1", type: "resize", height: 9, fills }), { id: "1", type: "resize", height: 9, fills: fills === true });
    assert.equal(navigationTarget("https://example.test/a?b=1")?.kind, "external");
    for (const [own, to] of [["http://localhost:38472/tasks?task=T-0001", "/tasks?task=T-0001"], ["http://127.0.0.1:38472/library?item=x#part", "/library?item=x"], ["https://dodd.example.test/missions", "/missions"]]) assert.deepEqual(navigationTarget(own, "https://dodd.example.test"), { kind: "dashboard", href: to }, own);
    for (const no of ["http://localhost:38472/review?tab=history", "http://localhost:38472/api/lessons", "http://localhost:3000/missions", `http://u:${"p"}@localhost:38472/missions`, "https://dodd.example.test/projects/ATLAS?tab=access", ""]) assert.equal(navigationTarget(no, "https://dodd.example.test"), null, no);
    assert.equal(navigationTarget("http://example.test/")?.kind, undefined);
  });

  await check("the folds of a report pass only in their one form, and not without end", () => {
    const fold = ["0123456789abcdef", 0, 1, 1], message = (folds: unknown, all: unknown = "f".repeat(16)) => ({ dodd: "view/1", id: "1", type: "folds", all, folds, href: "/missions" });
    assert.deepEqual(bridgeMessage(message([fold])), { id: "1", type: "folds", all: "f".repeat(16), folds: [fold] });
    assert.equal(bridgeMessage(message(Array(200).fill(fold)))?.folds?.length, 200);
    const [key] = fold;
    for (const bad of ["x", null, {}, Array(201).fill(fold), [fold, null], [[key, 0, 1]], [[key, 0, 1, 1, 1]], [["March: Details", 0, 1, 1]], [[`${key}0`, 0, 1, 1]], [[key, -1, 1, 1]], [[key, 0, 0, 1]], [[key, 0.5, 1, 1]], [[key, 0, 1e9, 1]], [[key, 0, 1, true]], [[key, 0, 1, 2]], [{ 0: key, 1: 0, 2: 1, 3: 1, length: 4 }]]) {
      assert.equal(bridgeMessage(message(bad)), null, JSON.stringify(bad).slice(0, 80));
    }
    // A list with holes is none, and what a list or a fold carries beside its values doesn't go along.
    assert.equal(bridgeMessage(message(new Array(200))), null);
    assert.equal(bridgeMessage(message([new Array(4)])), null);
    const carrying = Object.assign([...fold], { more: "x".repeat(100) });
    const taken = bridgeMessage(message(Object.assign([carrying], { more: "x".repeat(100) })))!.folds!;
    assert.deepEqual([Object.keys(taken), Object.keys(taken[0]!)], [["0"], ["0", "1", "2", "3"]]);
    assert.equal(bridgeMessage(message([[key, 7, 1, 1]])), null, "the seventh of one");
    for (const bad of [null, "", "F".repeat(16), ["f".repeat(16)]]) assert.equal(bridgeMessage(message([fold], bad as unknown)), null, JSON.stringify(bad));
    const may = foldsGate(3);
    assert.deepEqual([0, 1, 2, 3, 999, 1000, 1001, 1002, 1003].map(may), [true, true, true, false, false, true, true, true, false]);
  });

  await check("a link that leads nowhere says what to do; an address is shown only where the frame sent a harmless one", async () => {
    const { refusedLink } = await import("../lib/refused-link");
    const said = (href: string, mode: "report" | "app" = "report") => { const no = refusedLink(href, mode, "https://dodd.example.test"); return "address" in no ? no : no.text; };
    assert.deepEqual(said("http://example.test/a b?c=1"), { address: "http://example.test/a%20b?c=1" }, "as the browser writes it");
    assert.deepEqual(said("http://localhost:3000/board", "app"), { address: "http://localhost:3000/board" }, "another program on this computer");
    for (const own of ["/review/activation?group=x", "http://localhost:38472/review?tab=history", "https://dodd.example.test/projects/ATLAS?tab=access", "http://localhost.:38472/review?tab=history", "https://dodd.example.test./missions"]) assert.equal(said(own), "This link can't be opened from a report. Open that page of Dodd from the menu.", own);
    for (const none of ["", `http://u:${"p"}@example.test/`, `https://u:${"p"}@example.test/`, "javascript:alert(1)", "file:///srv/plan.md", "Call this number"]) assert.equal(said(none), "This link can't be opened from a report. To follow it, open the report's file in a browser.", none);
    assert.equal(said("", "app"), "This link can't be opened from an app. An app can only open pages of Dodd and addresses in the web.");
    for (const at of ["/docs/plan.md", "/docs/plan.md?page=2#top", "https://dodd.example.test/files/sum.xlsx"]) assert.equal(said(at), "This link can't be opened from a report. To follow it, open the report's file in a browser.", at);
  });

  await check("the action route is the page's own request only, and takes nothing from the request but the action and input", async () => {
    for (const headers of [{ host: HOST, "content-type": "application/json" }, { ...BROWSER, origin: "null" }]) {
      assert.equal((await act({ action: "task.get", input: { id: "T-0001" }, artifact: artifact() }, headers)).status, 403);
    }
    const tooBig = await act({ action: "task.get", input: { pad: "x".repeat(70 * 1024) }, artifact: artifact() });
    assert.equal(tooBig.status, 413);
  });

  await check("U3 with no grant every call is out-of-scope; granting takes effect on the next call; a revoke too, while the app stays served", async () => {
    const answer = async (body: unknown) => (await (await act(body)).json()) as { ok: boolean; code?: string; result?: unknown; digest?: string; prompt?: { destination: string; effect: string } };
    assert.deepEqual(await answer({ action: "knowledge.propose", input: {}, artifact: artifact() }), { ok: false, code: "out-of-scope" });
    const grant = (actions: string[], triggers: string[] = []) => views.grantView(workspace, "ATLAS", { actions, saves: [], feeds: [], triggers, artifact: artifact() as never, ifRevision: views.openProjectGrantStore(workspace).snapshot().revision });
    grant(["knowledge.propose", "project.trigger"], ["deploy"]);
    const digest = (await (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: workspace }).read({ project: "ATLAS", sourceId: "atlas-guide" })).source.provenance!.digest;
    const made = await answer({ action: "knowledge.propose", input: { sourceId: "atlas-guide", expectedDigest: digest, text: "# Atlas\nFrom the app.\n", reason: "App suggestion." }, artifact: artifact() });
    assert.equal(made.ok, true, JSON.stringify(made));
    // U4: Review shows the view as the proposal's origin.
    const id = (made.result as { id: string }).id;
    const { createProjectContextService } = await import("@dodd/project-context");
    assert.equal(createProjectContextService({ workspaceRoot: workspace }).getUpdate({ project: "ATLAS", proposalId: id }).origin, "view:ATLAS/app");
    assert.equal(fs.readFileSync(path.join(workspace, "content/projects/atlas/README.md"), "utf8"), "# Atlas\nGuide.\n", "never applied");
    // An outward action: confirm-required with the dialog's text; a stale artifact is refused.
    const ask = await answer({ action: "project.trigger", input: { name: "deploy", input: {} }, artifact: artifact() });
    assert.equal(ask.code, "confirm-required");
    assert.deepEqual(ask.prompt, { action: "project.trigger", destination: "https://example.test/hooks/deploy", effect: "Starts the staging deploy" });
    assert.deepEqual(await answer({ action: "project.trigger", input: { name: "deploy", input: {} }, artifact: { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 } }), { ok: false, code: "stale" });
    // Revoke while the app is open: the next call is out-of-scope; the document is still served.
    grant(["project.trigger"], ["deploy"]);
    assert.deepEqual(await answer({ action: "knowledge.propose", input: {}, artifact: artifact() }), { ok: false, code: "out-of-scope" });
    const app = views.approvedApp(workspace, "ATLAS") as { digest: string };
    assert.equal((await doc("app", `?rev=${app.digest}`)).status, 200);
    // A newly approved revision: no grant, every call out-of-scope until granted again.
    const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:ATLAS/app")!;
    activation.approveGroup(workspace, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: row.approved!.effectiveDigest });
    assert.deepEqual(await answer({ action: "project.trigger", input: { name: "deploy", input: {} }, artifact: artifact() }), { ok: false, code: "out-of-scope" });
  });

  console.log(`Project document checks passed (${passed}).`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  try { if (process.platform === "win32") fs.rmdirSync(path.join(workspace, "content/projects/atlas/elsewhere")); else fs.unlinkSync(path.join(workspace, "content/projects/atlas/elsewhere")); } catch { /* none */ }
  fs.rmSync(workspace, { recursive: true, force: true });
});
