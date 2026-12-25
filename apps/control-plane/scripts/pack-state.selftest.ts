// @selftest react-server
// Pack state and the on/off switch (lib/pack-state.ts, POST /api/packs/<id>/enabled), over the contract pack
// fixture in a temporary workspace:
//   node --conditions=react-server --import tsx scripts/pack-state.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import http from "node:http";
import { once } from "node:events";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import fs from "node:fs";
import path from "node:path";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

async function main() {
  const fx = installContractPack("dodd-pack-state-");
  const ws: string = fx.ws;
  const prior = process.env.DODD_HOME;
  const closers: (() => void)[] = []; // open handles (the stand-in control port, the jobs database) closed at the end
  try {
    process.env.DODD_HOME = ws;
    fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n  - ${fx.moduleRoot.replace(/\\/g, "/")}\njobs:\n  notes-digest:\n    enabled: true\n`);
    const machine = path.join(ws, ".dodd", "machine.yaml");
    const data = {
      "dodd.config.yaml": null,
      ".dodd/cache/fx-notes/feed.json": '{"rows":[1]}\n',
      [`.dodd/packs/${CONTRACT_PACK_ID}/state.json`]: '{"cursor":"c-7"}\n',
      ".dodd/run-state/notes-digest.json": '{"lastRun":"2026-12-01T09:00:00Z"}\n',
      "content/ops-runs/notes-digest/2026-12/2026-12-01-notes-digest.md": "# Digest\n",
    } as Record<string, string | null>;
    for (const [rel, text] of Object.entries(data)) {
      if (text === null) continue;
      fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
      fs.writeFileSync(path.join(ws, rel), text);
    }
    const snapshot = () => Object.keys(data).map((rel) => fs.readFileSync(path.join(ws, rel), "utf8")).join("\0");
    const before = snapshot();

    const { packStates, supervisorPost, turnedOffPack } = await import("../lib/pack-state");
    const { shownState } = await import("../lib/pack-row");
    const { POST } = await import("../app/api/packs/[id]/enabled/route");
    const { listPacks } = await import("../lib/data/packs");
    const { ROOT } = await import("../lib/config");
    const state = () => packStates(ROOT, ws).find((p) => p.id === CONTRACT_PACK_ID);
    const notesPage = () => listPacks().some((p) => p.pages.some((page) => page.href.endsWith("/notes")));
    const host = "127.0.0.1:38611";
    const post = (id: string, body: unknown, browser = true) => POST(new Request(`http://${host}/api/packs/${id}/enabled`, {
      method: "POST",
      headers: browser ? { host, origin: `http://${host}`, "sec-fetch-site": "same-origin", "content-type": "application/json" } : { host, "content-type": "application/json" },
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ id }) });

    // Active, switchable, its page in the rail; no machine registry yet.
    assert.equal(state()?.state, "active", JSON.stringify(state()));
    assert.equal(state()?.switchable, true);
    assert.equal(state()?.override, null);
    assert.ok(notesPage(), "the active pack's page is in the rail");

    // Not from the dashboard page: refused, nothing written.
    let res = await post(CONTRACT_PACK_ID, { enabled: false }, false);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, "browser-only");
    assert.equal(fs.existsSync(machine), false, "a refused request writes nothing");

    // Turning it on while it is on writes nothing, and never creates the registry.
    res = await post(CONTRACT_PACK_ID, { enabled: true });
    assert.equal(res.status, 200);
    assert.equal(fs.existsSync(machine), false, "a no-op switch creates no machine registry");

    // The system refuses the write: a sentence, without its code and without a path.
    const open = fs.openSync;
    fs.openSync = ((file: fs.PathLike, ...rest: [fs.OpenMode]) => {
      if (String(file).includes("machine.yaml.")) throw Object.assign(new Error(`EACCES: permission denied, open '${file}'`), { code: "EACCES" });
      return open(file, ...rest);
    }) as typeof fs.openSync;
    syncBuiltinESMExports();
    try {
      res = await post(CONTRACT_PACK_ID, { enabled: false });
      assert.deepEqual([res.status, (await res.json()).error], [422, "The settings of this computer can't be written: Dodd isn't allowed to write there. Check that their folder can be written to, then try again."]);
    } finally {
      fs.openSync = open;
      syncBuiltinESMExports();
    }
    assert.equal(fs.existsSync(machine), false, "and nothing is written");

    // A stand-in for the supervisor's control port (status.json + control-token, as service-supervisor.mjs writes).
    const calls: { path: string; token: string }[] = [];
    const control = http.createServer((q, a) => {
      if (q.url === "/status") {
        a.writeHead(200, { "Content-Type": "application/json" }).end("{}");
        return;
      }
      calls.push({ path: q.url ?? "", token: String(q.headers["x-dodd-supervisor-token"] ?? "") });
      a.writeHead(q.url === "/restart/pack-notes-sync" ? 200 : 404, { "Content-Type": "application/json" }).end("{}");
    });
    closers.push(() => control.close());
    const ready = once(control, "listening");
    control.listen(0, "127.0.0.1");
    await ready;
    const runDir = path.join(ws, ".dodd", "run");
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, "status.json"), JSON.stringify({ supervisor: { controlPort: (control.address() as { port: number }).port } }));
    fs.writeFileSync(path.join(runDir, "control-token"), "fixture-control-token");
    // A run long ago, so the fire that passes while the pack is off would be caught up at the next start.
    const { getJobsService } = await import("../lib/jobs");
    closers.push(() => getJobsService().close());
    getJobsService().store.recordSkip({ jobName: "notes-digest", trigger: "manual", at: "2000-01-01T00:00:00.000Z", reason: "selftest baseline" });
    assert.deepEqual(await supervisorPost(ws, "/status"), { status: 200 }, "the fixture supervisor answers through the published control port");

    // Off: only packOverrides.<id> is written; the rest of the registry is kept.
    fs.mkdirSync(path.dirname(machine), { recursive: true });
    // A key a newer core wrote at the top level (this core does not know it) must neither fail the switch nor be dropped.
    fs.writeFileSync(machine, "version: 1\npackOverrides:\n  other-pack: { enabled: false }\nfutureSection:\n  mode: strict\n");
    res = await post(CONTRACT_PACK_ID, { enabled: false });
    assert.equal(res.status, 200, await res.clone().text());
    const offAnswer = await res.json();
    assert.deepEqual({ id: offAnswer.id, enabled: offAnswer.enabled, override: offAnswer.override }, { id: CONTRACT_PACK_ID, enabled: false, override: false });
    assert.deepEqual(offAnswer.services, [{ id: "notes-sync", outcome: "restarted" }], "off restarts the pack's supervised service, which then refuses");
    assert.deepEqual(calls, [{ path: "/restart/pack-notes-sync", token: "fixture-control-token" }], "the control port is asked with its token");
    assert.match(offAnswer.restartNote, /next Dodd start/, "the answer says what waits for a restart");
    assert.deepEqual(offAnswer.skippedFires, [], "switching off settles nothing");
    const off = fs.readFileSync(machine, "utf8");
    assert.match(off, new RegExp(`${CONTRACT_PACK_ID}:\\s*\\n\\s*enabled: false`));
    assert.match(off, /other-pack:\s*\n\s*enabled: false/, "another pack's override is kept");
    assert.match(off, /futureSection:\s*\n\s*mode: strict/, "an unknown top-level key is kept, and did not make the switch fail");
    assert.equal(state()?.state, "disabled");
    assert.equal(state()?.override, false);
    assert.equal(notesPage(), false, "a pack that is off has no page in the rail or under More");
    // Its pack page says it is turned off (not "not found"); an unknown id, or an active pack, is not that.
    assert.equal(turnedOffPack(ROOT, ws, CONTRACT_PACK_ID)?.id, CONTRACT_PACK_ID, "an off pack is known as turned off");
    assert.equal(turnedOffPack(ROOT, ws, "no-such-pack"), null);
    // The row shows the switch's answer at once: off while the page is the one read before it, and the server's word from the next read on.
    const offNow = { to: "disabled", at: Date.now() } as const;
    const readAt = (ms: number) => new Date(offNow.at + ms).toISOString();
    assert.equal(shownState("active", readAt(-5), offNow), "disabled", "the row shows Off before the refreshed page arrives");
    assert.equal(shownState("active", readAt(5), offNow), "active", "and the server's state after");
    assert.equal(shownState("active", readAt(5), null), "active");
    assert.equal(snapshot(), before, "turning a pack off keeps its config, caches, state, run state and history");

    // On: the override goes (no lock says otherwise) and everything comes back.
    res = await post(CONTRACT_PACK_ID, { enabled: true });
    const onAnswer = await res.json();
    assert.deepEqual({ id: onAnswer.id, enabled: onAnswer.enabled, override: onAnswer.override }, { id: CONTRACT_PACK_ID, enabled: true, override: null });
    assert.deepEqual(onAnswer.skippedFires, ["notes-digest"], "switching on records the fire that passed as skipped");
    assert.equal(calls.length, 2, "on restarts the service role too");
    fs.rmSync(runDir, { recursive: true, force: true });
    assert.doesNotMatch(fs.readFileSync(machine, "utf8"), new RegExp(CONTRACT_PACK_ID));
    assert.equal(state()?.state, "active");
    assert.equal(turnedOffPack(ROOT, ws, CONTRACT_PACK_ID), null, "an active pack is not turned off");
    assert.ok(notesPage(), "the page is back");
    assert.equal(snapshot(), before, "turning it on again finds the same data");

    // A lock whose portable default is off: on writes an explicit override.
    const { installedIdentity } = await import("@dodd/core-lib/pack-gate");
    const { parsePackManifest, stringifyPacksLock } = await import("@dodd/core-lib/pack-host");
    const manifest = parsePackManifest(fs.readFileSync(path.join(fx.packDir, "dodd.pack.yaml"), "utf8")).manifest!;
    fs.writeFileSync(path.join(ws, "dodd.packs.lock.json"), stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([[CONTRACT_PACK_ID, { version: "1.0.0", source: "fixture", artifact: installedIdentity(fx.packDir, manifest)!, enabled: false }]]) }));
    assert.equal(state()?.state, "disabled", "the lock turns it off by default");
    res = await post(CONTRACT_PACK_ID, { enabled: true });
    const lockAnswer = await res.json();
    assert.equal(lockAnswer.override, true);
    assert.deepEqual(lockAnswer.services, [{ id: "notes-sync", outcome: "no-supervisor" }], "no supervisor: nothing to restart, said so");
    assert.equal(state()?.state, "active");
    fs.rmSync(path.join(ws, "dodd.packs.lock.json"));

    // Rows the switch must not touch. A folder whose manifest is damaged has no trustworthy id: switching it would
    // write an override the gate takes as identity evidence and hold every manifest-less folder. And a pack that
    // cannot run for another reason: the switch is shown disabled, and the route refuses.
    const extra = (rel: string, files: Record<string, string>) => {
      for (const [f, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(ws, rel, f)), { recursive: true });
        fs.writeFileSync(path.join(ws, rel, f), text);
      }
      return path.join(ws, rel, "modules").replace(/\\/g, "/");
    };
    const roots = [
      fx.moduleRoot.replace(/\\/g, "/"),
      extra("packs/damaged-pack", { "dodd.pack.yaml": "schema: dodd.pack/9\nid: damaged-pack\n", "modules/damaged-mod/dodd.module.yaml": "name: damaged-mod\n" }),
      extra("packs/legacy-pack", { "package.json": "{}", "modules/legacy-mod/dodd.module.yaml": "name: legacy-mod\n" }),
      extra("packs/fx-incompat", { "dodd.pack.yaml": 'schema: dodd.pack/1\nid: fx-incompat\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=9.0.0" }\n', "modules/incompat-mod/dodd.module.yaml": "name: incompat-mod\n" }),
    ];
    fs.writeFileSync(path.join(ws, "dodd.config.yaml"), `moduleRoots:\n${roots.map((r) => `  - ${r}`).join("\n")}\n`);
    fs.rmSync(machine, { force: true }); // start clean: an override for an unclaimed id holds every manifest-less folder (the gate rule)
    const { listModules, jobSources } = await import("@dodd/jobs");
    const legacyLoaded = () => listModules(jobSources(ROOT, ws).moduleRoots, { workspaceRoot: ws, coreRoot: ROOT }).modules.some((m) => m.name === "legacy-mod");
    const row = (id: string) => packStates(ROOT, ws).find((p) => p.id === id);
    assert.ok(legacyLoaded(), "the manifest-less pack loads");
    assert.equal(row("damaged-pack")?.switchable, false, "a damaged manifest gets no switch");
    const machineExisted = fs.existsSync(machine);
    assert.equal((await post("damaged-pack", { enabled: false })).status, 404, "and the route refuses it");
    assert.equal(fs.existsSync(machine), machineExisted, "nothing written");
    assert.ok(legacyLoaded(), "so other manifest-less packs keep loading");
    assert.equal(row("fx-incompat")?.switchable, true);
    assert.match(row("fx-incompat")?.switchBlocked ?? "", /would not change this/, "a pack that cannot run shows a disabled switch with the reason");
    res = await post("fx-incompat", { enabled: true });
    assert.equal(res.status, 409, "and the route refuses a switch that cannot help");
    assert.equal((await res.json()).code, "no-effect");

    // The page's loader (lib/pages/versions.ts): every pack has a row and a panel, also one that does not run; it only reads.
    // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
    registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
    const { loadVersionsPage } = await import("../lib/pages/versions");
    const { loadVersion } = await import("../lib/pages/version");
    const readFiles = () => fs.readdirSync(ws, { recursive: true, encoding: "utf8" }).sort().join("\n");
    const filesBefore = readFiles();
    const page = await loadVersionsPage();
    assert.equal(page.error, undefined);
    const listed = Object.fromEntries(page.rows.map((r) => [r.id, r]));
    assert.deepEqual([listed["fx-incompat"]?.state.label, listed["damaged-pack"]?.state.label], ["Not compatible", "Unavailable"]);
    assert.equal(listed[CONTRACT_PACK_ID]?.facts?.includes("page"), true, JSON.stringify(listed[CONTRACT_PACK_ID]));
    for (const { id } of page.rows) assert.equal((await loadVersion(id)).row?.id, id, "each one opens");
    assert.equal((await loadVersion(CONTRACT_PACK_ID)).kind, "pack");
    assert.equal((await loadVersion("fx-incompat")).kind, "held");
    const torn = await loadVersion("damaged-pack"); // its dodd.pack.yaml can't be read
    assert.deepEqual([torn.kind, torn.modules, torn.jobs], ["held", [], []]);
    assert.ok(torn.why && torn.words.length, "it says why, in the words of the check too");
    assert.equal(readFiles(), filesBefore, "reading the page writes nothing");
    // A checkout whose changes `git status` can't count is not called clean: the row, the panel and a notice say so.
    const checkout = path.join(ws, "packs", "legacy-pack");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture", "-c", "commit.gpgsign=false", ...args], { cwd: checkout, stdio: "pipe" });
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "made up");
    const unknown = (p: Pick<typeof page, "partial">) => p.partial.filter((e) => /local changes are not known/.test(e.reason)).map((e) => e.name).sort();
    const said = async (id: string) => (await loadVersion(id)).release.find((d) => d.label === "Code")?.value;
    const clean = await loadVersionsPage();
    assert.deepEqual([await said("legacy-pack"), unknown(clean)], ["Not at a release tag", []], "an answered question: none");
    const index = path.join(ws, "not-an-index");
    fs.writeFileSync(index, "not an index\n".repeat(20));
    process.env.GIT_INDEX_FILE = index; // `git status` fails in every checkout, and nothing else does
    try {
      const blind = await loadVersionsPage();
      assert.deepEqual([await said("legacy-pack"), unknown(blind)], ["Not at a release tag, local changes not known", ["Dodd core", "legacy-pack"]]);
      assert.doesNotMatch((await said("core")) ?? "", /no local changes/, "the core's open row does not call itself clean");
      for (const [id, name] of [["core", "Dodd core"], ["legacy-pack", "legacy-pack"]] as const) assert.deepEqual(unknown(await loadVersion(id)), [name], "each names its own checkout only");
      assert.deepEqual(blind.partial.filter((e) => /local changes are not known/.test(e.reason) && /[\\/]/.test(e.reason)), [], "without the folders of this PC");
    } finally {
      delete process.env.GIT_INDEX_FILE;
    }
    fs.rmSync(index);
    // Tags that can't be listed are not "no release waits".
    const { releasesWaiting } = await import("../lib/data/install");
    assert.ok(Array.isArray(await releasesWaiting()));
    // Only a tag on main is a release, as for the updater: one on a side branch, or on stage alone, is not offered.
    const offered = async () => (await releasesWaiting()).find((r) => r.name === "legacy-pack")?.to ?? null;
    git("branch", "-M", "main");
    fs.writeFileSync(path.join(checkout, "package.json"), '{ "name": "legacy-pack", "version": "1.0.0" }\n');
    git("tag", "v1.1.0");
    assert.equal(await offered(), "1.1.0");
    git("checkout", "-q", "-b", "side");
    git("commit", "-q", "--allow-empty", "-m", "not released");
    git("tag", "v1.2.0");
    assert.equal(await offered(), "1.1.0", "a tag that is not on main is no release");
    const { packReleases } = await import("../lib/data/install");
    const head = async () => { const [p] = await packReleases([checkout]); return [p!.atTag, p!.offMain ?? null, p!.noMain ?? false]; };
    assert.deepEqual(await head(), [null, "1.2.0", false], "a checkout that sits on such a tag is at no release");
    git("remote", "add", "origin", "https://example.invalid/made-up.git");
    await assert.rejects(releasesWaiting(), /can't be listed/, "the main of origin was never fetched: not \"none waits\"");
    assert.deepEqual(await head(), [null, null, true], "nor the one that it sits on");
    git("update-ref", "refs/remotes/origin/main", "refs/heads/main");
    assert.equal(await offered(), "1.1.0");
    git("update-ref", "refs/dodd/release-check/main", "HEAD");
    assert.equal(await offered(), "1.2.0", "the main that the release check fetched counts first");
    // A check, then a release, then `git pull`: origin's main has the tag, the check's copy is behind it. The check is old, the tag is good.
    git("update-ref", "refs/dodd/release-check/main", "refs/heads/main");
    git("checkout", "-q", "main");
    git("commit", "-q", "--allow-empty", "-m", "released after the check");
    git("tag", "v1.3.0");
    git("update-ref", "refs/remotes/origin/main", "refs/heads/main");
    assert.deepEqual(await head(), ["1.3.0", null, false]);
    git("checkout", "-q", "side");
    assert.deepEqual(await head(), [null, "1.2.0", false], "origin's main lacks it too: that is known");
    fs.writeFileSync(path.join(checkout, ".git", "packed-refs"), "not a ref\n");
    await assert.rejects(releasesWaiting(), /can't be listed/);
    fs.rmSync(path.join(checkout, ".git"), { recursive: true, force: true });

    // One store that can't be read is named, and the rest is shown.
    writeMachineFile(ws, "version: 1\npackOverrides: [\n");
    const damaged = await loadVersionsPage();
    assert.ok(damaged.error || damaged.partial.length || damaged.rows.some((r) => r.reasons.length), "a damaged machine file is said");
    assert.ok(!JSON.stringify([damaged.error, damaged.partial]).includes(JSON.stringify(ws).slice(1, -1)), "without the folders of this PC");
    fs.rmSync(machine);

    // A restart still starting when the control call gives up is reported as starting, not as no supervisor.
    const { applySwitchEffects } = await import("../lib/pack-state");
    writeMachineFile(ws, `version: 1\npackOverrides:\n  ${CONTRACT_PACK_ID}: { enabled: false }\n`);
    const slow = await applySwitchEffects(ROOT, ws, CONTRACT_PACK_ID, true, { settle: () => [], request: async () => ({ status: 0, timedOut: true }) });
    assert.deepEqual(slow.services, [{ id: "notes-sync", outcome: "starting" }]);
    fs.rmSync(machine);

    // Bad requests.
    assert.equal((await post("no-such-pack", { enabled: false })).status, 404);
    assert.equal((await post("Bad_Id", { enabled: false })).status, 422);
    assert.equal((await post(CONTRACT_PACK_ID, { enabled: "no" })).status, 400);
    console.log("Pack state, the browser-only switch, data kept across off and on, and the rail passed");
  } finally {
    if (prior === undefined) delete process.env.DODD_HOME;
    else process.env.DODD_HOME = prior;
    for (const close of closers) {
      try {
        close();
      } catch {
        /* already closed */
      }
    }
    try {
      fx.cleanup();
    } catch (e) {
      console.error(`cleanup: ${(e as Error).message}`);
    }
  }
}

main().then(
  () => process.exit(process.exitCode ?? 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
