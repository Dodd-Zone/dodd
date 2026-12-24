// @selftest react-server
// Self-test (G9, frames 0121-0126): the rows of App access and the grant a click sends. The rows come from the
// real capability list of a temporary workspace with an approved app; the grant that nextGrant builds is accepted
// by the real grant route as an owner click, keeps what was granted, adds only what was ticked, and a revoke
// removes only what was named. Nothing is ever granted without a request that is the page's own click.
// Run: node --conditions=react-server --import tsx scripts/project-access.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-access-")));
process.env.DODD_HOME = workspace;
const put = (rel: string, text: string) => {
  const file = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const VIEW = [
  "schema: dodd.view/1", "label: Atlas workspace", "entry: index.html", "scripts: [app.js]",
  "actions: [task.get, task.update, knowledge.propose, project.data.save, project.feed.read, project.trigger]",
  "saves: { notes: { schema: { type: object, properties: { text: { type: string } }, required: [text], additionalProperties: false } } }",
  "feeds: [btc, eth]",
  "triggers: { deploy: { schema: { type: object, properties: {}, additionalProperties: false } } }", "",
].join("\n");
let passed = 0;
const check = async (name: string, run: () => unknown) => { await run(); passed += 1; console.log(`ok ${passed}: ${name}`); };

async function main() {
  put("dodd.config.yaml", "{}\n");
  put(".gitignore", "/.dodd/\n");
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\n");
  put("content/projects/atlas/app/view.yaml", VIEW);
  put("content/projects/atlas/app/index.html", "<main></main>\n");
  put("content/projects/atlas/app/app.js", "// one\n");
  put(".dodd/machine.yaml", JSON.stringify({ version: 1, providers: { http: { btc: { kind: "feed", url: "https://example.test/btc.json", projects: ["ATLAS"] } } } }));
  const activation = await import("@dodd/activation");
  const views = await import("@dodd/project-context/project-views");
  const { accessRows, actionRights, nextGrant } = await import("../lib/project-access");
  const { grantResponse } = await import("../lib/project-app-api");
  const approve = () => {
    const row = activation.pendingGroups(workspace).groups.find((g) => g.group === "view:ATLAS/app")!;
    activation.approveGroup(workspace, { group: row.group, expectedCurrentDigest: row.current!.digest, expectedApprovedDigest: row.approved?.effectiveDigest ?? null });
  };
  activation.approveCurrentGroups(workspace, { expected: {} });
  approve();

  const caps = () => views.viewCapabilities(workspace, "ATLAS");
  const rows = () => accessRows(caps().capabilities, caps().earlier);
  const click = (add: string[], remove: string[], ownerClick = true) => {
    const c = caps();
    if (c.app.status !== "ok") throw new Error("no app");
    return grantResponse(workspace, "ATLAS", { ...nextGrant(rows(), new Set(add), new Set(remove)), artifact: c.app.artifact, ifRevision: c.revision, confirmed: true }, ownerClick);
  };

  await check("what works through an action: itself, and each file, feed or request that it carries; nothing without it", () => {
    const feeds = (...on: string[]) => actionRights(accessRows([
      ...["project.feed.read", "project.trigger"].map((name) => ({ kind: "action" as const, name })), { kind: "feed" as const, name: "btc" }, { kind: "feed" as const, name: "eth" },
    ].map((c) => (on.includes(c.name) ? { ...c, state: "on" as const } : { ...c, state: "off" as const, reason: "not-granted" as const })), null))["project.feed.read"];
    assert.deepEqual([feeds(), feeds("btc", "eth"), feeds("project.feed.read"), feeds("project.feed.read", "btc"), feeds("project.feed.read", "btc", "project.trigger")].map((f) => f!.rights.join()),
      ["", "", "action:project.feed.read", "action:project.feed.read,feed:btc", "action:project.feed.read,feed:btc"]);
    assert.equal(feeds()!.title, "Read feeds");
  });

  await check("a freshly approved app: every declared capability is a request, none granted, none ticked by default", () => {
    const r = rows();
    assert.equal(r.length, 6 + 1 + 2 + 1);
    assert.ok(r.every((x) => !x.granted && !x.on && x.declared && !x.earlier));
    assert.deepEqual(nextGrant(r, new Set(), new Set()), { actions: [], saves: [], feeds: [], triggers: [] }, "with no tick, the grant is empty");
    assert.match(r.find((x) => x.id === "action:task.update")!.effect, /never move a task to another project/);
    assert.match(r.find((x) => x.id === "trigger:deploy")!.effect, /once you confirm each one/);
  });

  await check("a request that is not the owner's click grants nothing, whatever it carries", () => {
    const res = click(["action:task.get"], [], false);
    assert.equal(res.status, 403);
    assert.deepEqual(caps().capabilities.filter((c) => c.state === "on"), []);
    assert.equal(fs.existsSync(path.join(workspace, ".dodd", "project-grants.json")), false);
  });

  await check("granting adds exactly what was ticked", () => {
    assert.equal(click(["action:task.get", "action:project.data.save", "action:project.feed.read", "save:notes", "feed:btc"], []).status, 200);
    const r = rows();
    assert.deepEqual(r.filter((x) => x.granted).map((x) => x.id), ["action:project.data.save", "action:project.feed.read", "action:task.get", "save:notes", "feed:btc"]);
    assert.ok(r.filter((x) => x.granted).every((x) => x.on && !x.note));
    assert.equal(r.filter((x) => !x.granted).length, 5);
  });

  await check("a second grant keeps the first; a granted feed that is not configured says it does nothing", () => {
    assert.equal(click(["feed:eth"], []).status, 200);
    const r = rows();
    assert.deepEqual(r.filter((x) => x.granted).map((x) => x.id).sort(), ["action:project.data.save", "action:project.feed.read", "action:task.get", "feed:btc", "feed:eth", "save:notes"]);
    const eth = r.find((x) => x.id === "feed:eth")!;
    assert.deepEqual([eth.granted, eth.on], [true, false]);
    assert.match(eth.note!, /not set up on this computer/);
  });

  await check("a revoke removes only what was named, and the last one removes the entry", () => {
    assert.equal(click([], ["feed:btc"]).status, 200);
    assert.deepEqual(rows().filter((x) => x.granted).map((x) => x.id).sort(), ["action:project.data.save", "action:project.feed.read", "action:task.get", "feed:eth", "save:notes"]);
    for (const id of ["action:project.data.save", "action:project.feed.read", "action:task.get", "feed:eth", "save:notes"]) assert.equal(click([], [id]).status, 200);
    assert.deepEqual(rows().filter((x) => x.granted), []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(workspace, ".dodd", "project-grants.json"), "utf8")).views.length, 0);
  });

  await check("a save, feed or trigger is On only when the action that carries it is granted too", () => {
    assert.equal(click(["action:task.get", "save:notes", "feed:btc"], []).status, 200);
    let r = rows();
    for (const id of ["save:notes", "feed:btc"]) {
      const row = r.find((x) => x.id === id)!;
      assert.deepEqual([row.granted, row.on], [true, false], id);
    }
    assert.match(r.find((x) => x.id === "save:notes")!.note!, /without “Save files”/);
    assert.match(r.find((x) => x.id === "feed:btc")!.note!, /without “Read feeds”/);
    assert.equal(r.find((x) => x.id === "action:task.get")!.on, true);
    assert.equal(click(["action:project.data.save"], []).status, 200);
    r = rows();
    assert.equal(r.find((x) => x.id === "save:notes")!.on, true, "granting its action turns the save on");
    assert.equal(r.find((x) => x.id === "feed:btc")!.on, false, "another carrier does not");
    assert.equal(click([], ["action:project.data.save"]).status, 200);
    assert.equal(rows().find((x) => x.id === "save:notes")!.on, false, "revoking the action turns it off again");
    for (const id of ["action:task.get", "save:notes", "feed:btc"]) assert.equal(click([], [id]).status, 200);
  });

  await check("a new approved revision has no grant; the earlier selection is offered, never ticked", () => {
    assert.equal(click(["action:task.get", "feed:btc"], []).status, 200);
    put("content/projects/atlas/app/app.js", "// two\n");
    approve();
    const r = rows();
    assert.ok(r.every((x) => !x.granted && !x.on), "the grant is void for the new revision");
    assert.deepEqual(r.filter((x) => x.earlier).map((x) => x.id), ["action:task.get", "feed:btc"]);
    assert.deepEqual(nextGrant(r, new Set(), new Set()), { actions: [], saves: [], feeds: [], triggers: [] });
  });

  await check("a stale page (the app moved on) is refused and grants nothing", () => {
    const before = caps();
    const res = grantResponse(workspace, "ATLAS", { ...nextGrant(rows(), new Set(["action:task.get"]), new Set()), artifact: { algorithm: "sha256", digest: "0".repeat(64), bytes: 1 }, ifRevision: before.revision, confirmed: true }, true);
    assert.equal(res.status, 409);
    assert.deepEqual(caps().capabilities.filter((c) => c.state === "on"), []);
  });

  await check("a granted name the app no longer declares drops out of the next grant instead of being refused", () => {
    const r = accessRows([
      { kind: "action", name: "task.get", state: "on" },
      { kind: "feed", name: "old", state: "off", reason: "not-declared" },
      { kind: "action", name: "task.update", state: "off", reason: "not-granted" },
    ], null);
    assert.equal(r.find((x) => x.name === "old")!.granted, true);
    assert.match(r.find((x) => x.name === "old")!.note!, /no longer asks for it/);
    assert.deepEqual(nextGrant(r, new Set(["action:task.update"]), new Set()), { actions: ["task.get", "task.update"], saves: [], feeds: [], triggers: [] });
    const odd = accessRows([{ kind: "action", name: "x", state: "off", reason: "not-registered" }, { kind: "action", name: "y", state: "off", reason: "not-granted" }], null);
    assert.deepEqual(odd.map((x) => [x.name, x.granted, x.declared]), [["x", false, false], ["y", false, true]], "granted comes from an explicit set of reasons");
  });

  fs.rmSync(workspace, { recursive: true, force: true });
  console.log(`project access selftest: ${passed} passed`);
}
main().catch((error) => { console.error(error); process.exit(1); });
