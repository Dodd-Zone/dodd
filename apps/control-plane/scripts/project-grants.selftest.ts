// @selftest react-server
// Project app grants (gh-contract 4.5, tests W1-W5), through the dashboard routes: an app
// is an activation group `view:<KEY>/app`; approving its code grants nothing; each
// capability is the owner's click on the grant route, nothing is preselected, and a grant
// binds the approved digest, so a newly approved revision starts with none. Temp workspace.
//
//   node --conditions=react-server --import tsx scripts/project-grants.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-grants-")));
process.env.DODD_HOME = workspace;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;

const HOST = "127.0.0.1:39181";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const CURL = { host: HOST, "content-type": "application/json" };
const put = (rel: string, text: string) => {
  const file = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const VIEW = [
  "schema: dodd.view/1", "label: Atlas workspace", "entry: index.html", "scripts: [app.js]", "styles: [app.css]",
  "actions: [task.get, task.update, knowledge.propose, project.data.save, project.feed.read, project.trigger]",
  "saves: { notes: { schema: { type: object, properties: { text: { type: string, maxLength: 4000 } }, required: [text], additionalProperties: false } } }",
  "feeds: [btc, eth]",
  "triggers: { deploy: { schema: { type: object, properties: {}, additionalProperties: false } } }", "",
].join("\n");
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed++; console.log(`ok ${passed}: ${name}`); };

async function main() {
  put("dodd.config.yaml", "{}\n");
  put(".gitignore", "/.dodd/\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\n");
  put("content/projects/orbit/project.yaml", "version: 1\nkey: ORBIT\nname: Orbit\n");
  put("content/projects/atlas/app/view.yaml", VIEW);
  put("content/projects/atlas/app/index.html", "<main><dodd-header>Atlas</dodd-header></main>\n");
  put("content/projects/atlas/app/app.js", "dodd.action('task.get', { id: 'T-0001' });\n");
  put("content/projects/atlas/app/app.css", "main { padding: 8px; }\n");
  put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: {
    btc: { kind: "feed", url: "https://example.test/btc.json", projects: ["ATLAS"] },
    deploy: { kind: "trigger", url: "https://example.test/hooks/deploy", projects: ["ATLAS"], effect: "Starts the staging deploy" },
  } } }));
  const activation = await import("@dodd/activation");
  const views = await import("@dodd/project-context/project-views");
  const { POST } = await import("../app/api/projects/[key]/app/grants/route");
  const { GET } = await import("../app/api/projects/[key]/app/capabilities/route");
  const params = (key: string) => ({ params: Promise.resolve({ key }) });
  const grant = (key: string, body: unknown, headers: Record<string, string> = BROWSER) =>
    POST(new Request(`http://${HOST}/api/projects/${key}/app/grants`, { method: "POST", headers, body: JSON.stringify(body) }), params(key));
  const caps = async (key = "ATLAS") => (await (await GET(new Request(`http://${HOST}/api/projects/${key}/app/capabilities`), params(key))).json()) as ReturnType<typeof views.viewCapabilities>;
  const grantFile = path.join(workspace, ".dodd", "project-grants.json");
  const fileText = () => (fs.existsSync(grantFile) ? fs.readFileSync(grantFile, "utf8") : null);
  const approveApp = () => {
    const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:ATLAS/app")!;
    return activation.approveGroup(workspace, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: row.approved?.effectiveDigest ?? null });
  };

  await check("the app folder is a view group; it is not part of the first approval and nothing runs before it is approved", async () => {
    assert.deepEqual(activation.scanViews(workspace).groups.map((g) => g.key), ["view:ATLAS/app"]);
    assert.equal(activation.currentSetPreview(workspace).approve.some((a) => a.group.startsWith("view:")), false, "D24: app code is never in the first approval");
    assert.equal(views.approvedApp(workspace, "ATLAS").status, "none");
    activation.approveCurrentGroups(workspace, { expected: {} });
    assert.equal(views.approvedApp(workspace, "ATLAS").status, "unapproved");
    const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:ATLAS/app");
    assert.equal(row?.state, "new");
    assert.deepEqual(row?.members?.map((m) => m.path).sort(), ["app.css", "app.js", "index.html", "view.yaml"]);
  });

  await check("W1 approving the code grants nothing: every capability is off and nothing is preselected", async () => {
    approveApp();
    const app = views.approvedApp(workspace, "ATLAS");
    assert.equal(app.status, "ok");
    const list = await caps();
    assert.equal(list.app.status, "ok");
    assert.equal(list.revision, null);
    assert(list.capabilities.length >= 9 && list.capabilities.every((c) => c.state === "off"), JSON.stringify(list.capabilities));
    assert.equal(views.currentViewGrant(workspace, "ATLAS"), null);
    assert.equal(views.viewAuthority(workspace, "ATLAS", "ws"), null);
  });

  const artifact = () => (views.approvedApp(workspace, "ATLAS") as { artifact: { algorithm: "sha256"; digest: string; bytes: number } }).artifact;
  const body = (extra: Record<string, unknown> = {}) => ({ actions: ["task.get", "project.feed.read"], saves: [], feeds: ["btc"], triggers: [], artifact: artifact(), ifRevision: null, confirmed: true, ...extra });

  await check("W1 granting is an owner click only: no Origin, Origin only, Sec-Fetch-Site only and Origin: null are 403 with nothing written", async () => {
    for (const headers of [CURL, { ...CURL, origin: `http://${HOST}` }, { ...CURL, "sec-fetch-site": "same-origin" }, { ...BROWSER, origin: "null" }, { ...BROWSER, host: "evil.test", origin: "http://evil.test" }]) {
      const r = await grant("ATLAS", body(), headers);
      assert.equal(r.status, 403, JSON.stringify(headers));
      assert.equal(((await r.json()) as { code: string }).code, "browser-only");
    }
    assert.equal((await grant("ATLAS", body({ confirmed: false }))).status, 400);
    assert.equal(fileText(), null);
  });

  await check("W2 a stale artifact or store revision is 409 and writes nothing; a name view.yaml does not declare is 422", async () => {
    assert.equal((await grant("ATLAS", body({ artifact: { ...artifact(), digest: "0".repeat(64) } }))).status, 409);
    assert.equal((await grant("ATLAS", body({ actions: ["task.get", "pack.install"] }))).status, 422);
    assert.equal((await grant("ATLAS", body({ saves: ["other"] }))).status, 422);
    assert.equal((await grant("ORBIT", body())).status, 409, "ORBIT has no approved app");
    assert.equal(fileText(), null);
    const ok = await grant("ATLAS", body());
    assert.equal(ok.status, 200);
    const result = (await ok.json()) as { revision: string; grant: { actions: string[] } };
    assert.deepEqual(result.grant.actions, ["project.feed.read", "task.get"]);
    assert.equal((await grant("ATLAS", body({ ifRevision: null }))).status, 409, "the page's store revision is stale");
    const authority = views.viewAuthority(workspace, "ATLAS", "ws")!;
    assert.deepEqual(authority.actor, { kind: "granted", id: "view:ATLAS/app", workspace: "ws", projects: ["ATLAS"], actions: ["project.feed.read", "task.get"] });
    assert.deepEqual(authority.view.feeds, ["btc"]);
    // Revoking is the same route with a smaller set; an empty set removes the entry.
    const smaller = await grant("ATLAS", body({ actions: ["task.get"], feeds: [], ifRevision: result.revision }));
    assert.equal(smaller.status, 200);
    const s = (await smaller.json()) as { revision: string };
    assert.deepEqual(views.viewAuthority(workspace, "ATLAS", "ws")!.actor.actions, ["task.get"]);
    const none = await grant("ATLAS", { actions: [], saves: [], feeds: [], triggers: [], artifact: artifact(), ifRevision: s.revision, confirmed: true });
    assert.equal(none.status, 200);
    assert.equal(views.currentViewGrant(workspace, "ATLAS"), null);
  });

  await check("W5 declared but not granted, granted but no longer declared, not configured on this machine: off with the reason", async () => {
    const r = await grant("ATLAS", body({ actions: ["task.get", "project.trigger", "project.feed.read"], feeds: ["btc", "eth"], triggers: ["deploy"], saves: ["notes"], ifRevision: (await caps()).revision }));
    assert.equal(r.status, 200);
    const list = await caps();
    const state = (kind: string, name: string) => list.capabilities.find((c) => c.kind === kind && c.name === name);
    assert.deepEqual(state("action", "task.get"), { kind: "action", name: "task.get", state: "on" });
    assert.deepEqual(state("action", "task.update"), { kind: "action", name: "task.update", state: "off", reason: "not-granted" });
    assert.deepEqual(state("feed", "eth"), { kind: "feed", name: "eth", state: "off", reason: "not-configured" });
    assert.deepEqual(state("trigger", "deploy"), { kind: "trigger", name: "deploy", state: "on" });
    // A grant the store holds for a name the approved view.yaml no longer declares.
    const doc = JSON.parse(fs.readFileSync(grantFile, "utf8"));
    doc.views[0].feeds.push("gone");
    fs.writeFileSync(grantFile, `${JSON.stringify(doc)}\n`);
    assert.deepEqual((await caps()).capabilities.find((c) => c.name === "gone"), { kind: "feed", name: "gone", state: "off", reason: "not-declared" });
    assert(!views.viewAuthority(workspace, "ATLAS", "ws")!.view.feeds.includes("gone"));
    // A feed the owner removes from the machine file is off at once.
    put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: { deploy: { kind: "trigger", url: "https://example.test/hooks/deploy", projects: ["ATLAS"], effect: "Starts the staging deploy" } } } }));
    assert.deepEqual(views.viewAuthority(workspace, "ATLAS", "ws")!.view.feeds, []);
  });

  await check("W3 a newly approved app revision has no grants; the earlier selection is offered, unticked", async () => {
    put("content/projects/atlas/app/app.js", "dodd.action('task.update', {});\n");
    assert.notEqual(views.currentViewGrant(workspace, "ATLAS"), null, "a working change alone keeps the approved revision and its grant");
    approveApp();
    assert.equal(views.currentViewGrant(workspace, "ATLAS"), null);
    assert.equal(views.viewAuthority(workspace, "ATLAS", "ws"), null);
    const list = await caps();
    assert(list.capabilities.every((c) => c.state === "off"));
    assert.deepEqual(list.earlier?.triggers, ["deploy"]);
  });

  await check("W4 damaged or missing state grants nothing; a damaged grant file refuses writes", async () => {
    assert.equal((await grant("ATLAS", body({ ifRevision: (await caps()).revision }))).status, 200);
    assert.notEqual(views.viewAuthority(workspace, "ATLAS", "ws"), null);
    const saved = fs.readFileSync(grantFile);
    fs.writeFileSync(grantFile, "{");
    assert.equal(views.viewAuthority(workspace, "ATLAS", "ws"), null);
    assert.equal((await caps()).storeError, true);
    assert.equal((await grant("ATLAS", body())).status, 422);
    fs.writeFileSync(grantFile, saved);
    const state = activation.stateFile(workspace);
    fs.renameSync(state, `${state}.aside`);
    assert.equal(views.viewAuthority(workspace, "ATLAS", "ws"), null, "no activation state: no app, no grant");
    fs.renameSync(`${state}.aside`, state);
    assert.notEqual(views.viewAuthority(workspace, "ATLAS", "ws"), null);
  });

  await check("a linked app folder or two projects with one key is never a group", async () => {
    fs.mkdirSync(path.join(workspace, "elsewhere"), { recursive: true });
    fs.symlinkSync(path.join(workspace, "elsewhere"), path.join(workspace, "content/projects/orbit/app"), process.platform === "win32" ? "junction" : "dir");
    try {
      const scan = activation.scanViews(workspace);
      assert.deepEqual(scan.groups.map((g) => g.key), ["view:ATLAS/app"]);
      assert.deepEqual(scan.held.map((h) => [h.key, h.reason]), [["view:ORBIT/app", "outside-root"]]);
    } finally {
      if (process.platform === "win32") fs.rmdirSync(path.join(workspace, "content/projects/orbit/app")); else fs.unlinkSync(path.join(workspace, "content/projects/orbit/app"));
    }
    put("content/projects/copy/project.yaml", "version: 1\nkey: ATLAS\nname: Copy\n");
    assert.deepEqual(activation.scanViews(workspace).groups, []);
    assert.equal(activation.viewFolder(workspace, "view:ATLAS/app"), null);
    fs.rmSync(path.join(workspace, "content/projects/copy"), { recursive: true });
  });

  console.log(`Project grant checks passed (${passed}).`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
