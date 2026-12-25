// @selftest react-server
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

async function main() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-provider-"));
  process.env.DODD_HOME = workspace;
  let now = Date.now();
  const clock = mock.method(Date, "now", () => now);
  try {
    const { contributions } = await import("../lib/data/contributions");
    const { buildInboundFeed, inboundCachedCount } = await import("../lib/data/inbound");
    const { buildAttention } = await import("../lib/data/attention");
    assert.ok(!contributions().inbound.some(source => source.id === "github"), "core has no GitHub source without its package");
    assert.ok(!(await buildInboundFeed()).sources.github);
    const pack = path.join(workspace, "external");
    const modules = path.join(pack, "modules");
    const base = { type: "item", source: "example", srcLabel: "Example" };
    const source = { rows: [
      { ...base, key: "example" },
      { ...base, key: "ask", type: "pr-review", decision: { kind: "review-request", label: "Review requested" } },
      { ...base, key: "bad-kind", decision: { kind: "Not A Kind" } },
      { ...base, key: "spoof", id: "other:spoof", decision: { kind: "review-request" }, source: "other" },
      { ...base, key: "k".repeat(501), decision: { kind: "review-request" } },
      // The same key three times: newest activity wins; a tie goes to the later row.
      { ...base, key: "dup", title: "old", age_iso: "2026-01-01T00:00:00Z" },
      { ...base, key: "dup", title: "newest", age_iso: "2026-03-01T00:00:00Z" },
      { ...base, key: "dup", title: "middle", age_iso: "2026-02-01T00:00:00Z" },
      { ...base, key: "tie", title: "first", age_iso: "2026-01-01T00:00:00Z" },
      { ...base, key: "tie", title: "second", age_iso: "2026-01-01T00:00:00Z" },
    ], cached: false };
    fs.mkdirSync(path.join(modules, "example"), { recursive: true });
    fs.mkdirSync(path.join(modules, "broken"), { recursive: true });
    fs.writeFileSync(path.join(pack, "package.json"), '{"name":"example"}');
    fs.writeFileSync(path.join(pack, "provider.cjs"), [
      "exports.version = 1;",
      "exports.createDashboardProvider = () => ({",
      "readSource: async () => (" + JSON.stringify(source) + "),",
      "cachedSource: () => { throw new Error('cache read failed'); },",
      "attention: () => { throw new Error('attention failed'); }",
      "});",
    ].join("\n"));
    const manifest = (name: string, entry: string) => JSON.stringify({
      name, dashboardProvider: { version: 1, entry },
      contributes: {
        inbound: [{ id: name, label: name, reader: "provider", renderer: "github" }],
        attention: [{ id: "notice", rule: "provider", source: name }],
      },
    });
    fs.writeFileSync(path.join(modules, "example/dodd.module.yaml"), manifest("example", "../../provider.cjs"));
    fs.writeFileSync(path.join(modules, "broken/dodd.module.yaml"), manifest("broken", "../../missing.cjs"));
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), JSON.stringify({ moduleRoots: [modules] }));
    now += 3000;
    const installed = contributions();
    assert.ok(installed.providers.example);
    assert.ok(installed.problems.inbound.some(message => message.includes("broken") && message.includes("could not load")));
    const feed = await buildInboundFeed();
    assert.equal(feed.sources.example.rows[0].key, "example");
    // The host gives each row its identity and passes on only a well-formed decision marker.
    const byKey = new Map(feed.sources.example.rows.map(row => [row.key, row]));
    assert.equal(byKey.get("example")?.id, "example:example");
    assert.equal(byKey.get("example")?.decision, undefined, "a routine row has no decision");
    assert.deepEqual(byKey.get("ask")?.decision, { kind: "review-request", label: "Review requested" });
    assert.equal(byKey.get("bad-kind")?.decision, undefined, "a malformed marker leaves the row routine");
    assert.equal(byKey.get("spoof")?.id, "example:spoof", "a provider cannot set its own identity");
    assert.deepEqual(byKey.get("spoof")?.decision, { kind: "review-request", label: null });
    assert.equal(feed.sources.example.rows.filter(row => row.key === "dup").length, 1, "a repeated key is one row");
    assert.equal(byKey.get("dup")?.title, "newest", "the row with the newest activity wins, wherever it is");
    assert.equal(byKey.get("tie")?.title, "second", "a tie goes to the later row");
    const long = byKey.get("k".repeat(501));
    assert.ok(long && long.id === undefined && long.decision === undefined, "a row with an unusable key has no identity and no decision");
    assert.match(feed.sources.broken.error ?? "", /provider is unavailable/);
    assert.doesNotThrow(() => inboundCachedCount(), "a cache callback cannot break the shell");
    const attention = buildAttention({
      jobs: [], reports: [], inbound: feed, ci: null, rules: installed.attention,
    });
    assert.ok(attention.some(item => item.title === "Package attention check failed"));

    // One that fails while it starts is not started with every look, but after a minute, and at once when its file has changed.
    const failing = (how: string) => fs.writeFileSync(path.join(workspace, "missing.cjs"), `exports.version = 1; exports.createDashboardProvider = () => { globalThis.starts = (globalThis.starts ?? 0) + 1; ${how} };`);
    const starts = () => { const problem = contributions().problems.inbound.find(message => message.startsWith("broken: ")); return [(globalThis as { starts?: number }).starts, problem?.split(": ").at(-1)]; };
    fs.writeFileSync(path.join(workspace, "package.json"), '{"name":"example"}');
    failing("throw new Error('not today');");
    fs.writeFileSync(path.join(modules, "broken/dodd.module.yaml"), manifest("broken", "../../../missing.cjs"));
    fs.rmSync(path.join(pack, "package.json"));
    now += 3000;
    assert.deepEqual(starts(), [1, "not today"]);
    now += 3000;
    assert.deepEqual(starts(), [1, "not today"], "still named, and not started again");
    now += 60_000;
    assert.deepEqual(starts(), [2, "not today"], "it may work by now");
    failing("return { presentRows: (id, source) => source };  ");
    now += 3000;
    assert.deepEqual(starts(), [3, undefined], "its file has changed");
    fs.writeFileSync(path.join(pack, "package.json"), '{"name":"example"}');
    fs.writeFileSync(path.join(modules, "broken/dodd.module.yaml"), manifest("broken", "../../missing.cjs"));

    // A contract pack (dodd.pack.yaml with schema dodd.pack/1) loads its provider through the pack host,
    // turns off through the private override without touching its data, and comes back unchanged.
    const feedPack = path.join(workspace, "feed-pack");
    fs.mkdirSync(path.join(feedPack, "modules/acme-feed"), { recursive: true });
    fs.mkdirSync(path.join(feedPack, "dist"), { recursive: true });
    fs.writeFileSync(path.join(feedPack, "package.json"), '{"name":"feed-pack"}');
    fs.writeFileSync(path.join(feedPack, "dist/provider.cjs"), [
      "exports.version = 1;",
      "exports.createDashboardProvider = (ctx) => ({",
      "readSource: async () => ({ rows: [{ key: 'feed-' + ctx.config.site, type: 'item', source: 'acme-feed', srcLabel: 'Acme' }], cached: false }),",
      "cachedSource: () => null,",
      "});",
    ].join("\n"));
    fs.writeFileSync(path.join(feedPack, "dodd.pack.yaml"), [
      "schema: dodd.pack/1", "id: acme-feed", "version: 1.0.0", "packApi: 1", 'host: { core: ">=0.41.0 <1.0.0" }',
      "contributions:", "  - { id: inbound, type: provider, entry: dist/provider.cjs }", "",
    ].join("\n"));
    fs.writeFileSync(path.join(feedPack, "modules/acme-feed/dodd.module.yaml"), JSON.stringify({
      name: "acme-feed", config: { site: { default: "default" } },
      dashboardProvider: { version: 1, entry: "../../dist/provider.cjs" },
      contributes: { inbound: [{ id: "acme-feed", label: "Acme", reader: "provider", renderer: "github" }] },
    }));
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), JSON.stringify({
      moduleRoots: [modules, path.join(feedPack, "modules")], modules: { "acme-feed": { config: { site: "kept" } } },
    }));
    const kept = [".dodd/cache/acme-feed.json", ".dodd/packs/acme-feed/state.json"].map(rel => path.join(workspace, rel));
    for (const file of kept) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '{"rows":[],"cursor":7}');
    }
    const data = () => [path.join(workspace, "dodd.config.yaml"), ...kept].map(file => fs.readFileSync(file, "utf8")).join("\0");
    const before = data();
    const machine = path.join(workspace, ".dodd/machine.yaml");
    now += 3000;
    let live = contributions();
    assert.ok(live.providers["acme-feed"], "contract pack provider loads through the pack host");
    assert.equal((await buildInboundFeed()).sources["acme-feed"].rows[0].key, "feed-kept");
    fs.writeFileSync(machine, "version: 1\npackOverrides:\n  acme-feed: { enabled: false }\n");
    now += 3000;
    live = contributions();
    assert.ok(!live.providers["acme-feed"], "disabled pack: provider not loaded");
    assert.ok(!live.inbound.some(s => s.id === "acme-feed") && !live.modules.some(m => m.name === "acme-feed"), "disabled pack: no source, no module");
    assert.ok(!(await buildInboundFeed()).sources["acme-feed"], "disabled pack: no Inbound source");
    assert.ok(!live.problems.inbound.some(p => p.includes("acme-feed")), "an owner-disabled pack is not a problem");
    assert.equal(data(), before, "disable keeps config, cache and pack state");
    fs.rmSync(machine);
    now += 3000;
    live = contributions();
    assert.ok(live.providers["acme-feed"], "re-enabled pack: provider back");
    assert.equal((await buildInboundFeed()).sources["acme-feed"].rows[0].key, "feed-kept", "re-enabled pack: same config");
    assert.equal(data(), before, "re-enable keeps data");
    const { installedIdentity } = await import("@dodd/core-lib/pack-gate");
    const { readPackManifestFile } = await import("@dodd/core-lib/pack-host");
    const pinned = installedIdentity(feedPack, readPackManifestFile(path.join(feedPack, "dodd.pack.yaml")).manifest!)!;
    fs.writeFileSync(path.join(workspace, "dodd.packs.lock.json"), JSON.stringify({ schema: "dodd.packs.lock/1", packs: {
      "acme-feed": { version: "1.0.0", source: "synthetic", artifact: pinned },
    } }));
    now += 3000;
    live = contributions();
    assert.ok(live.providers["acme-feed"], "lock pins the installed identity: provider loads");
    // Only the provider file changes: the dashboard must notice without any other watched input changing.
    const providerFile = path.join(feedPack, "dist/provider.cjs");
    fs.appendFileSync(providerFile, "\n// edited after locking\n");
    now += 3000;
    live = contributions();
    assert.ok(!live.providers["acme-feed"], "provider edited after locking: provider not loaded");
    assert.ok(live.problems.inbound.some(p => p.includes("acme-feed") && p.includes("artifact-mismatch")), "lock identity mismatch is reported");
    // Install status lists held packs, not only modules a core update skipped.
    const { listModules, jobSources } = await import("@dodd/jobs");
    const { coreVersion } = await import("@dodd/core-lib");
    const { ROOT, WORKSPACE_ROOT } = await import("../lib/config");
    const { installPackProblems } = await import("../lib/data/install");
    const statusModules = listModules(jobSources(ROOT, WORKSPACE_ROOT).moduleRoots, { coreVersion: coreVersion(ROOT), workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT });
    const statusProblems = installPackProblems(statusModules.errors, statusModules.packErrors);
    assert.ok(statusProblems.some(p => p.module === "acme-feed" && p.message.includes("artifact-mismatch")), "install status lists a held pack");
    assert.equal(statusProblems.filter(p => p.module === "acme-feed").length, 1, "a held pack is listed once");
    // A lock entry no installed folder declares makes manifest-less pack folders uncertain; the core's own
    // modules are never a pack and keep loading.
    const coreModules = (c: typeof live) => c.modules.filter(m => !m.root.startsWith(workspace)).map(m => m.name).sort().join(",");
    fs.rmSync(path.join(workspace, "dodd.packs.lock.json"));
    now += 3000;
    const coreBefore = coreModules(contributions());
    fs.writeFileSync(path.join(workspace, "dodd.packs.lock.json"), JSON.stringify({ schema: "dodd.packs.lock/1", packs: {
      "acme-gone": { version: "1.0.0", source: "synthetic", artifact: pinned },
    } }));
    now += 3000;
    live = contributions();
    assert.ok(coreBefore.length > 0 && coreModules(live) === coreBefore, `core modules unaffected by pack identity (${coreModules(live)})`);
    assert.ok(!live.modules.some(m => m.name === "example"), "a manifest-less pack folder is held while a locked id is unclaimed");
    // A lock entry for a pack installed on another machine, with its modules recorded, holds nothing and is shown
    // in install status as a note next to the held packs.
    fs.writeFileSync(path.join(workspace, "dodd.packs.lock.json"), JSON.stringify({ schema: "dodd.packs.lock/1", packs: {
      "acme-away": { version: "1.0.0", source: "synthetic", modules: ["away-module"], artifact: pinned },
    } }));
    now += 3000;
    live = contributions();
    assert.ok(live.modules.some(m => m.name === "example"), "a lock entry for a pack not installed here holds no other pack");
    const { installPackNotes } = await import("../lib/data/install");
    const away = listModules(jobSources(ROOT, WORKSPACE_ROOT).moduleRoots, { coreVersion: coreVersion(ROOT), workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT });
    const notes = installPackNotes(away.notes);
    assert.ok(notes.some(n => n.pack === "acme-away" && /not installed here/.test(n.message)), "install status notes a pack that is not installed here");
    assert.ok(!installPackProblems(away.errors, away.packErrors).some(p => p.module === "acme-away"), "a not-installed note is not a problem");
    const twice = { job: "pack:acme-feed", message: "pack 'acme-feed' needs core >=9.0.0" };
    assert.equal(installPackProblems([twice], [twice]).length, 1, "a gate error that also mentions core is listed once");
    // Two folders claiming one id give two identical gate errors; install status lists the row once.
    const dup = { job: "pack:dup-pack", message: "duplicate pack id 'dup-pack': claimed by 2 folders; its modules are not loaded" };
    assert.equal(installPackProblems([], [dup, { ...dup }]).length, 1, "identical held-pack rows are listed once");
    assert.equal(installPackProblems([], [dup, { ...dup, message: `${dup.message} (second)` }]).length, 2, "different messages for one pack are both listed");
    fs.rmSync(path.join(workspace, "dodd.packs.lock.json"));

    const { loadDashboardProvider } = await import("../lib/dashboard-provider");
    const moduleInfo = {
      name: "escape", dir: path.join(modules, "example"), root: modules,
      manifest: { name: "escape", config: {}, requires: { secrets: [], capabilities: [] },
        dashboardProvider: { version: 1 as const, entry: "../../../outside.cjs" } },
    };
    fs.writeFileSync(path.join(workspace, "outside.cjs"), "throw new Error('must not run');");
    assert.throws(() => loadDashboardProvider(moduleInfo, {
      workspace, cacheDir: path.join(workspace, ".dodd/cache"), config: {},
    }), /inside its package/);
    console.log("Optional providers: core-only, external discovery, failure isolation, path validation and pack host gate passed");
  } finally {
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    clock.mock.restore();
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

