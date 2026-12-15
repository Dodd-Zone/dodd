// Self-test: PUT /api/projects/<KEY> (contract G1a). The route edits a manifest in place and maps the
// writer's refusals to 404, 409 and 422; a request from another origin is refused before anything is read.
// Run: node --import tsx scripts/project-routes.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-routes-")));
process.env.DODD_HOME = root;
const file = path.join(root, "content/projects/atlas/project.yaml");
const original = "# Atlas, by hand\nversion: 1\nkey: ATL\nname: Atlas  # shown on the page\nstatus: active\n";
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, original);
fs.mkdirSync(path.join(root, "content/projects/other"), { recursive: true });
fs.writeFileSync(path.join(root, "content/projects/other/project.yaml"), "version: 1\nkey: OTH\nname: Other\n");

void (async () => {
  const { PUT } = await import("../app/api/projects/[key]/route");
  const { GET: logo } = await import("../app/api/projects/[key]/assets/logo/route");
  const { readProjectDocuments } = await import("@dodd/core-lib/project-identity");
  const revision = (key = "ATL") => readProjectDocuments(root, () => {}).canonical.find(({ manifest }) => manifest.key === key)!.revision;
  const call = (key: string, body: unknown) =>
    PUT(new Request(`http://localhost:38472/api/projects/${key}`, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ key }) });
  let passed = 0;
  const check = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  };

  await check("a patch is applied in place and answers with the new revision", async () => {
    const res = await call("ATL", { patch: { name: "Atlas Platform", status: "paused" }, ifRevision: revision() });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.revision, revision());
    assert.equal(body.manifest.name, "Atlas Platform");
    assert.equal(fs.readFileSync(file, "utf8"), "# Atlas, by hand\nversion: 1\nkey: ATL\nname: Atlas Platform  # shown on the page\nstatus: paused\naliases:\n  - Atlas\n");
  });

  await check("a stale revision is 409 and writes nothing", async () => {
    const before = fs.readFileSync(file, "utf8");
    const res = await call("ATL", { patch: { name: "Late" }, ifRevision: "0".repeat(64) });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).code, "conflict");
    assert.equal(fs.readFileSync(file, "utf8"), before);
  });

  await check("a shadowing alias is 409", async () => {
    assert.equal((await call("ATL", { patch: { aliases: ["OTH"] }, ifRevision: revision() })).status, 409);
  });

  await check("an invalid patch or result is 422", async () => {
    for (const patch of [{ branding: { accent: "red" } }, { name: null }, { key: "NEW" }, { ui: { nav: [] } }]) {
      const res = await call("ATL", { patch, ifRevision: revision() });
      assert.equal(res.status, 422, JSON.stringify(patch));
      assert.equal((await res.json()).code, "invalid");
    }
  });

  await check("a held lock is 503 busy, not a conflict; a stale or shadowing save says which; warnings name an unreadable file", async () => {
    const { takeLock, releaseLock } = await import("../../../packages/core-lib/src/locks.mjs");
    const lock = path.join(root, ".dodd", "locks", "project-identity.lock");
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    assert.ok(takeLock(lock, { pid: process.pid }, { isStale: () => false }).ok);
    try {
      const res = await call("ATL", { patch: { status: "active" }, ifRevision: revision() });
      assert.equal(res.status, 503);
      assert.equal((await res.json()).code, "busy");
    } finally { releaseLock(lock); }
    const stale = await (await call("ATL", { patch: { name: "Late" }, ifRevision: "0".repeat(64) })).json();
    assert.deepEqual([stale.code, stale.reason], ["conflict", "stale"]);
    const shadow = await (await call("ATL", { patch: { aliases: ["OTH"] }, ifRevision: revision() })).json();
    assert.deepEqual([shadow.code, shadow.reason], ["conflict", "shadow"]);
    fs.mkdirSync(path.join(root, "content/projects/broken"), { recursive: true });
    fs.writeFileSync(path.join(root, "content/projects/broken/project.yaml"), "version: 1\nkey: BRK\nname: Broken\nbranding:\n  accent: red\n");
    const ok = await call("ATL", { patch: { kind: "software" }, ifRevision: revision() });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).warnings, ["content/projects/broken/project.yaml"]);
    const renamed = await call("ATL", { patch: { name: "Atlas Core" }, ifRevision: revision() });
    assert.equal(renamed.status, 200, "a bad file whose key is readable does not block a rename");
    fs.mkdirSync(path.join(root, "content/projects/headless"), { recursive: true });
    fs.writeFileSync(path.join(root, "content/projects/headless/project.yaml"), "version: 1\nname: No key here\n");
    const blocked = await call("ATL", { patch: { name: "Renamed" }, ifRevision: revision() });
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).reason, "unreadable-identity");
    for (const d of ["broken", "headless"]) fs.rmSync(path.join(root, "content/projects", d), { recursive: true });
  });

  await check("an unknown or malformed key, a missing revision and a bad body are refused", async () => {
    assert.equal((await call("ZZZ", { patch: {}, ifRevision: "x" })).status, 404);
    assert.equal((await call("atlas", { patch: {}, ifRevision: "x" })).status, 400);
    assert.equal((await call("ATL", { patch: {} })).status, 400);
    assert.equal((await call("ATL", "not json")).status, 400);
  });

  await check("V1: the logo route serves a usable logo with a policy that stops an SVG running script, and 404s otherwise", async () => {
    const dir = path.join(root, "content/projects/brand");
    fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(dir, "project.yaml"), "version: 1\nkey: BRD\nname: Brand\nbranding:\n  logo: assets/logo.svg\n");
    fs.writeFileSync(path.join(dir, "assets/logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>');
    // One broken manifest elsewhere must not hide this project's logo.
    fs.mkdirSync(path.join(root, "content/projects/broken"), { recursive: true });
    fs.writeFileSync(path.join(root, "content/projects/broken/project.yaml"), "version: 1\nkey: BRK\nname: Broken\nbranding:\n  accent: red\n");
    const get = (key: string) => logo(new Request(`http://localhost:38472/api/projects/${key}/assets/logo`), { params: Promise.resolve({ key }) });
    const res = await get("BRD");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/svg+xml");
    assert.equal(res.headers.get("content-security-policy"), "sandbox; default-src 'none'");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.match(await res.text(), /<svg/);
    fs.writeFileSync(path.join(dir, "assets/logo.svg"), "not an image");
    const refused = await get("BRD");
    assert.equal(refused.status, 404);
    assert.equal(refused.headers.get("content-security-policy"), "sandbox; default-src 'none'", "even a refusal carries the policy");
    assert.equal((await get("ATL")).status, 404, "a project with no logo");
    assert.equal((await get("ZZZ")).status, 404);
    assert.equal((await get("atlas")).status, 400);
  });

  fs.rmSync(root, { recursive: true, force: true });
  console.log(`project routes selftest: ${passed} passed`);
})();
