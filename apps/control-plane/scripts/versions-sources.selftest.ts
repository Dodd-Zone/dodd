// @selftest react-server, slow
// Every source of System > Versions and updates, broken once (lib/pages/versions.ts, lib/data/version-sources.ts):
// missing, damaged, a folder in the place of a file and the other way round, and not allowed. Only what is missing may
// count as empty; everything else is named on the page and never shown as "none", the other packs stay, and the read
// after the repair is as it was before. An open row (lib/pages/version.ts) names what concerns it, and nothing of another one.
//   node --conditions=react-server --import tsx scripts/versions-sources.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { registerHooks } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { loadVersion as LoadOne } from "../lib/pages/version";
import type { loadVersionsPage as Load } from "../lib/pages/versions";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, installSiblingPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

type Page = Awaited<ReturnType<typeof Load>>;
type Open = Record<string, Awaited<ReturnType<typeof LoadOne>>>;
type How = "missing" | "damaged" | "kind" | "rights";
interface Source {
  rel: string;
  folder?: boolean;
  /** What a damaged file holds. */
  junk?: string;
  /** What names it: a part of the page that could not be read, or the alert about the packs. */
  named: RegExp;
  /** Breaks that say nothing: missing, where missing is empty. */
  empty?: How[];
  /** What the page may not say while it is broken. */
  never: (page: Page, open: Open) => void;
  /** Whose open row names it. */
  of: string[];
  /** This source holds every pack, so no other one stays. */
  all?: boolean;
}

const GIT = "fx-charts"; // a checkout of its own with a release tag, as an installed pack is
const PACKS = [GIT, CONTRACT_PACK_ID as string, "fx-off"];
const row = (page: Page, id: string) => page.rows.find((r) => r.id === id);
const checkSays = (page: Page) => page.install?.history.check.state?.label;
const attempts = (page: Page) => page.install?.history.rows?.map((r) => `${r.id} ${r.outcome}`) ?? null;
const noAdvice = (page: Page) => assert.ok(!JSON.stringify(page.install?.packNotes ?? []).includes("packOverrides"), "nobody is told to delete the \"off\" of a pack that is installed");

async function main() {
  const fx = installContractPack("dodd-versions-sources-");
  const ws: string = fx.ws;
  const beside = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-beside-")); // a pack stands beside the workspace, as docs/setup.md puts it
  const prior = process.env.DODD_HOME;
  let close = () => {};
  try {
    process.env.DODD_HOME = ws;
    const charts = installSiblingPack(beside, GIT, "1.0.0");
    const GIT_AT = path.relative(ws, charts.dir).replaceAll("\\", "/");
    const off = installSiblingPack(ws, "fx-off", "1.0.0");
    const put = (rel: string, body: unknown) => {
      fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
      fs.writeFileSync(path.join(ws, rel), typeof body === "string" ? body : `${JSON.stringify(body)}\n`);
    };
    put(`${GIT_AT}/package.json`, { name: GIT, version: "1.0.0", private: true });
    const git = (...args: string[]) => execFileSync("git", ["-C", charts.dir, "-c", "user.name=Fixture", "-c", "user.email=fixture", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { stdio: "ignore", windowsHide: true });
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "-m", "Release 1.0.0");
    git("tag", "v1.0.0");
    put("dodd.config.yaml", `moduleRoots:\n${[fx.moduleRoot, charts.moduleRoot, off.moduleRoot].map((r: string) => `  - ${r.replaceAll("\\", "/")}\n`).join("")}`);
    writeMachineFile(ws, "version: 1\npackOverrides:\n  fx-off: { enabled: false }\n");
    const at = new Date(Date.now() - 3_600_000).toISOString();
    const checked = (kind: string, name: string) => ({ kind, name, current: "1.0.0", latest: "1.0.0", newer: [], atTag: "1.0.0", fetchError: null });
    put(".dodd/cache/updates/release-check.json", { checkedAt: at, repos: [checked("core", "dodd-core"), checked("pack", GIT)] });
    put(".dodd/updates/status.json", { state: "updated", at, startedAt: at, attempt: "fixture-1", log: "updates/fixture-1.log", what: [`${GIT} 0.9.0 -> 1.0.0`] });
    put(".dodd/migrations.json", {});
    put("content/README.md", "# Made-up workspace\n");

    registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
    const { loadVersionsPage } = await import("../lib/pages/versions");
    const { loadVersion } = await import("../lib/pages/version");
    const { getJobsService } = await import("../lib/jobs");

    const names = (page: Page) => [...page.partial.map((p) => p.name), ...(page.install?.alerts ?? []).flatMap((a) => [a.text, ...(a.sources ?? []).map((s) => `${s.name} ${s.reason}`)])].join("\n");
    const opened = async (): Promise<Open> => Object.fromEntries(await Promise.all(["core", ...PACKS].map(async (id) => [id, await loadVersion(id)] as const)));
    /** What an open row says of a source. */
    const heard = (r: Open[string]) => JSON.stringify([r.partial, r.error?.reason, r.missing, r.kind, r.why, r.words]);
    /** Everything that hangs on the sources, without what the clock changes. */
    const shape = (page: Page) => JSON.stringify([page.rows, page.install, page.packsRead, page.checkedAt, page.checkUnread, page.partial, page.counts]);
    const canDeny = process.platform !== "win32" && process.getuid?.() !== 0;
    let ran = 0;

    async function breaks(source: Source, hows: How[], good: string, before: Open) {
      const file = path.join(ws, source.rel);
      const kept = `${file}.kept`;
      for (const how of hows) {
        const label = `${source.rel}, ${how}`;
        const there = fs.existsSync(file);
        if (how === "rights" && !there) fs.writeFileSync(file, "");
        const mode = how === "rights" ? fs.statSync(file).mode : 0;
        if (how === "rights") fs.chmodSync(file, 0);
        else {
          if (fs.existsSync(file)) fs.renameSync(file, kept);
          if (how === "damaged") fs.writeFileSync(file, source.junk ?? "{ not: [ closed");
          if (how === "kind") {
            if (source.folder) fs.writeFileSync(file, "");
            else fs.mkdirSync(file);
          }
        }
        try {
          const page = await loadVersionsPage();
          const open = await opened();
          assert.equal(page.error, undefined, `${label}: the page itself is there`);
          assert.ok(row(page, "core"), `${label}: the core stays`);
          if (source.empty?.includes(how)) assert.doesNotMatch(names(page), source.named, `${label}: missing is empty`);
          else {
            assert.match(names(page), source.named, `${label} is named`);
            source.never(page, open);
            for (const id of source.of) assert.match(heard(open[id]!), source.named, `${label}: the open row of ${id} names it`);
          }
          for (const [id, record] of Object.entries(open)) {
            if (source.of.includes(id)) continue;
            // The jobs of all packs are one reading: a folder that ends it leaves the jobs of the others not known, and nothing else.
            const partial = source.folder && record.jobs === null ? record.partial.filter((p) => p.name !== "Jobs") : record.partial;
            assert.equal(heard({ ...record, partial }), heard(before[id]!), `${label}: nothing of it in the open row of ${id}`);
          }
          if (!source.all && !source.rel.includes(CONTRACT_PACK_ID)) {
            assert.equal(row(page, CONTRACT_PACK_ID)?.installed, "1.0.0", `${label}: the other packs stay`);
            assert.equal(open[CONTRACT_PACK_ID]!.kind, "pack", `${label}: with what they hold`);
          }
          const said = JSON.stringify([page.partial, page.install?.alerts, ...Object.values(open).map(heard)]);
          for (const dir of [ws, beside]) assert.ok(!said.includes(path.basename(dir)), `${label}: without the folders of this PC: ${said}`);
          assert.equal(new Set(page.partial.map((p) => p.name)).size, page.partial.length, `${label}: named once`);
        } finally {
          if (how === "rights") fs.chmodSync(file, mode);
          if (how !== "rights" || !there) {
            fs.rmSync(file, { recursive: true, force: true });
            if (fs.existsSync(kept)) fs.renameSync(kept, file);
          }
        }
        assert.equal(shape(await loadVersionsPage()), good, `${label}: right again after the repair`);
        for (const id of source.of) assert.equal(heard(await loadVersion(id)), heard(before[id]!), `${label}: and the open row of ${id}`);
        ran++;
      }
    }
    const every: How[] = canDeny ? ["missing", "damaged", "kind", "rights"] : ["missing", "damaged", "kind"];

    // The run store first: once it is open, it stays open.
    const store = path.join(ws, ".dodd", "jobs", "run-state.db");
    fs.mkdirSync(path.dirname(store), { recursive: true });
    // Windows keeps a damaged one open until this process ends, so it could not be put right again here.
    for (const how of process.platform === "win32" ? (["kind"] as const) : (["damaged", "kind"] as const)) {
      if (how === "damaged") fs.writeFileSync(store, "this is no database, and it is long enough to be taken for one".repeat(20));
      else fs.mkdirSync(store);
      const page = await loadVersionsPage();
      assert.match(names(page), /^Jobs$/m, `the run store, ${how}, is named`);
      assert.match(row(page, CONTRACT_PACK_ID)?.facts ?? "", /jobs not known/, "never 0 jobs");
      const open = await opened();
      assert.deepEqual([open[CONTRACT_PACK_ID]!.kind, open[CONTRACT_PACK_ID]!.jobs, open[CONTRACT_PACK_ID]!.pages.length > 0], ["pack", null, true], "nor in the open row, which keeps its pages");
      assert.deepEqual(open[CONTRACT_PACK_ID]!.partial.map((p) => p.name), ["Jobs"]);
      assert.deepEqual(open.core!.partial, [], "the core has none");
      for (const end of ["", "-wal", "-shm", "-journal"]) fs.rmSync(`${store}${end}`, { recursive: true, force: true });
      ran++;
    }

    const first = await loadVersionsPage();
    close = () => getJobsService().close();
    const good = shape(first);
    const before = await opened();
    assert.deepEqual(Object.values(before).map((r) => [r.kind, r.partial.length]), [["core", 0], ["pack", 0], ["pack", 0], ["off", 0]], JSON.stringify(Object.values(before).map(heard)));
    assert.deepEqual(first.partial, [], "nothing is broken yet");
    assert.deepEqual(first.rows.map((r) => r.id), ["core", GIT, CONTRACT_PACK_ID, "fx-off"]);
    assert.match(row(first, CONTRACT_PACK_ID)!.facts ?? "", /\d+ of \d+ jobs? on/);
    assert.deepEqual([row(first, GIT)?.state.label, row(first, "fx-off")?.state.label, attempts(first)?.join(), checkSays(first)], ["Up to date", "Off", "dashboard:fixture-1 updated", "Done"], JSON.stringify(first.rows));

    const sources: Source[] = [
      { rel: "dodd.config.yaml", junk: "moduleRoots: 5\n", named: /dodd\.config\.yaml/, empty: ["missing"], all: true, of: PACKS, never: (p) => { assert.equal(p.packsRead, false, "never \"No pack is installed\""); noAdvice(p); } },
      ...[`${GIT_AT}/modules`, "packs/fx-off/modules"].map((rel): Source => ({ rel, folder: true, named: /the folder of fx-/, of: [rel.includes("fx-off") ? "fx-off" : GIT], never: (p) => { assert.equal(p.packsRead, false); noAdvice(p); } })),
      { rel: ".dodd/machine.yaml", junk: "version: 1\npackOverrides: [\n", named: /\.dodd\/machine\.yaml/, empty: ["missing"], all: true, of: PACKS, never: (p) => { assert.equal(row(p, CONTRACT_PACK_ID)?.state.label, "Unavailable", "held, and never on"); noAdvice(p); } },
      { rel: "dodd.packs.lock.json", named: /dodd\.packs\.lock\.json/, empty: ["missing"], all: true, of: PACKS, never: (p) => { assert.equal(row(p, CONTRACT_PACK_ID)?.state.label, "Unavailable"); noAdvice(p); } },
      { rel: `${GIT_AT}/modules/${GIT}/dodd.module.yaml`, junk: "name: 5\nrequires: what\n", named: new RegExp(GIT), empty: ["missing"], of: [GIT], never: (_, open) => assert.equal(open[GIT]!.kind, "unread", "the open row says that nothing of it is loaded, not that there is no such pack") },
      { rel: `packs/${CONTRACT_PACK_ID}/modules/fx-notes/jobs/notes-digest/config.yaml`, junk: "name: 5\n", named: /notes-digest/, empty: ["missing"], of: [CONTRACT_PACK_ID], never: (p) => assert.ok(row(p, GIT)) },
      { rel: ".dodd/migrations.json", named: /the record of the migrations|Migrations/, empty: ["missing"], of: [], never: (p) => assert.ok(!p.install || p.install.migrated === null, "never \"None waits\"") },
      { rel: ".dodd/updates/status.json", named: /the last update/, empty: ["missing"], of: [], never: (p) => assert.equal(attempts(p), null, "never \"No update has run\"") },
      { rel: ".dodd/updates/cli-status.json", named: /the last command-line upgrade/, empty: ["missing"], of: [], never: (p) => assert.deepEqual(attempts(p), ["dashboard:fixture-1 updated"], "the other one stays") },
      { rel: ".dodd/cache/updates/release-check.json", named: /the last release check/, empty: ["missing"], of: ["core", ...PACKS], never: (p) => { assert.equal(p.checkUnread, true); assert.equal(checkSays(p), "Could not be read"); assert.ok(!JSON.stringify(p.rows).toLowerCase().includes("not checked yet")); } },
      { rel: `${GIT_AT}/package.json`, named: /the version of fx-charts|the checkout of fx-charts/, empty: ["missing"], of: [GIT], never: (p) => assert.notEqual(row(p, GIT)?.state.label, "Up to date") },
      { rel: `${GIT_AT}/.git/HEAD`, named: /the checkout of fx-charts/, of: [GIT], never: (p) => assert.notEqual(row(p, GIT)?.state.label, "Up to date") },
    ];
    // The main that the release check fetched is a commit that is not there any more: git can't say which tags are on it.
    const ref = path.join(charts.dir, ".git/refs/dodd/release-check/main");
    fs.mkdirSync(path.dirname(ref), { recursive: true });
    fs.writeFileSync(ref, `${"1".repeat(40)}\n`);
    const lost = await loadVersionsPage();
    assert.match(names(lost), /the releases of fx-charts/);
    assert.deepEqual([row(lost, GIT)!.state.label, row(lost, GIT)!.newest, row(lost, "core")!.state.label], ["Not known", null, row(first, "core")!.state.label], "never \"Up to date\"");
    fs.rmSync(path.join(charts.dir, ".git/refs/dodd"), { recursive: true });
    for (const source of sources) await breaks(source, source.folder ? every.filter((h) => h !== "damaged") : every, good, before);

    // Files whose content is valid and still not what Dodd writes there.
    for (const [rel, junk] of [[".dodd/cache/updates/release-check.json", "{}"], [".dodd/cache/updates/release-check.json", "[]"], [".dodd/updates/status.json", '{"state":5}'], [".dodd/updates/status.json", `{"state":"failed","at":"${at}","what":"core"}`], [".dodd/updates/status.json", '{"state":"updated","at":"soon"}'],
      [".dodd/cache/updates/release-check.json", `{"checkedAt":"${at}","repos":[{"name":"dodd-core","latest":5}]}`], [".dodd/cache/updates/release-check.json", `{"checkedAt":"${at}","repos":[{"name":"dodd-core","unreleased":{"changes":5}}]}`], [".dodd/updates/cli-status.json", '{"state":"failed"}'], [".dodd/migrations.json", "null"]] as const) {
      await breaks({ ...sources.find((s) => s.rel === rel)!, junk }, ["damaged"], good, before);
    }
    fs.renameSync(path.join(ws, ".dodd/updates/status.json"), path.join(ws, "status.kept"));
    put(".dodd/updates/status.json", { state: 5 });
    assert.match((await loadVersionsPage()).partial.map((p) => p.reason).join(), /writes it anew\. Its content is not what Dodd writes there\.$/, "Dodd found that, and not the system");
    fs.renameSync(path.join(ws, "status.kept"), path.join(ws, ".dodd/updates/status.json"));
    // The receipts of the attempts: one that can't be read is named, and the others stay.
    put(".dodd/updates/history/older-1-1.json", { source: "updater", attempt: "older", state: "restarted", at: new Date(Date.now() - 7_200_000).toISOString(), what: [] });
    put(".dodd/upgrades/by-hand.json", { source: "cli", state: "failed", at: new Date(Date.now() - 9_000_000).toISOString(), before: [], after: [] });
    const all = ["dashboard:fixture-1 updated", "dashboard:older restarted", "terminal:by-hand failed"];
    const full = await loadVersionsPage();
    assert.deepEqual([attempts(full), full.partial], [all, []]);
    for (const [rel, n, folder] of [[".dodd/updates/history", 1, true], [".dodd/upgrades", 2, true], [".dodd/updates/history/older-1-1.json", 1, false], [".dodd/upgrades/by-hand.json", 2, false]] as const) {
      await breaks({ rel, folder, named: /the update history/, empty: ["missing"], of: [], never: (p) => { assert.deepEqual(attempts(p), all.filter((_, i) => i !== n)); assert.match(p.partial[0]!.reason, /The other attempts are there\.$/); } }, folder ? every.filter((h) => h !== "damaged") : every, shape(full), before);
    }
    for (const rel of [".dodd/updates/history", ".dodd/upgrades"]) fs.rmSync(path.join(ws, rel), { recursive: true });
    // The line that can't be read holds a setting: the place is said, and never the line.
    await breaks({ rel: "dodd.config.yaml", junk: 'modules:\n  fx-charts:\n    config:\n      apiKey: "value-of-fx-charts" oops\n', named: /dodd\.config\.yaml/, all: true, of: PACKS, never: (p, open) => { assert.ok(!JSON.stringify([p, open]).includes("value-of-fx-charts"), "no setting in the message"); assert.match(JSON.stringify(p.partial), /not valid YAML at line 4, column \d+\./); } }, ["damaged"], good, before);
    // The same for a job, where the parser gives no place and ends with the value.
    await breaks({ rel: `packs/${CONTRACT_PACK_ID}/modules/fx-notes/jobs/notes-digest/config.yaml`, junk: "name: notes-digest\nexec:\n  token: *made-up-value\n", named: /notes-digest/, of: [CONTRACT_PACK_ID], never: (p, open) => { assert.ok(!JSON.stringify([p, open]).includes("made-up-value"), "no value of a setting"); assert.match(JSON.stringify([p, open]), /It is not valid YAML\./); } }, ["damaged"], good, before);
    // A backslash in quotes, as in a path: that message begins like the schema's, and has the line of the file below it.
    for (const rel of [`packs/${CONTRACT_PACK_ID}/modules/fx-notes/jobs/notes-digest/config.yaml`, `packs/${CONTRACT_PACK_ID}/modules/fx-notes/dodd.module.yaml`]) {
      await breaks({ rel, junk: 'name: notes-digest\nexec:\n  token: "\\qmade-up-value"\n', named: /fx-notes|notes-digest/, of: [CONTRACT_PACK_ID], never: (p, open) => { assert.ok(!JSON.stringify([p, open]).includes("made-up-value"), `${rel}: no value of a setting`); assert.match(JSON.stringify([p, open]), /It is not valid YAML at line 3, column \d+\./); } }, ["damaged"], good, before);
    }
    // The pack's own manifest, in the row and in the open row.
    for (const junk of ["schema: dodd.pack/1\ndescription: *made-up-value\n", 'schema: dodd.pack/1\ndescription: "\\qmade-up-value"\n']) {
      const manifest = path.join(ws, "packs", CONTRACT_PACK_ID, "dodd.pack.yaml");
      const kept = fs.readFileSync(manifest);
      fs.writeFileSync(manifest, junk);
      try {
        const page = await loadVersionsPage();
        const said = JSON.stringify([page, await Promise.all(page.rows.map((r) => loadVersion(r.id)))]);
        assert.ok(!said.includes("made-up-value"), `no line of the manifest: ${said}`);
        assert.match(said, /not valid YAML/);
      } finally {
        fs.writeFileSync(manifest, kept);
      }
    }
    // A registry that has lost the very word for the packs: the pack host takes every pack as on, and the page says why.
    await breaks({ rel: ".dodd/machine.yaml", named: /\.dodd\/machine\.yaml/, of: PACKS, never: (p) => assert.equal(row(p, CONTRACT_PACK_ID)?.state.kind, first.rows.find((r) => r.id === CONTRACT_PACK_ID)!.state.kind) }, ["damaged"], good, before);
    // Settings that were saved and could not be opened since: once the rights are repaired the page is right again, without another save.
    if (canDeny) {
      const file = path.join(ws, "dodd.config.yaml");
      const { mode } = fs.statSync(file);
      fs.utimesSync(file, new Date(), new Date(Date.now() - 3 * 60_000));
      fs.chmodSync(file, 0);
      try {
        const page = await loadVersionsPage();
        assert.match(names(page), /dodd\.config\.yaml/);
        assert.equal(page.packsRead, false);
        noAdvice(page);
      } finally {
        fs.chmodSync(file, mode);
      }
      assert.equal(shape(await loadVersionsPage()), good, "right again once it can be read");
    }
    // A module folder inside a pack that can't be opened.
    if (canDeny) await breaks({ rel: `${GIT_AT}/modules/${GIT}`, folder: true, named: /the folder of the module fx-charts/, of: [GIT], never: (_, open) => assert.equal(open[GIT]!.kind, "unread") }, ["rights"], good, before);
    console.log(`Versions and updates: ${ran} broken sources named, the good ones kept, and right again after each repair${canDeny ? "" : " (without \"not allowed\": this user can't be denied)"}`);
  } finally {
    if (prior === undefined) delete process.env.DODD_HOME;
    else process.env.DODD_HOME = prior;
    close();
    try {
      fs.rmSync(beside, { recursive: true, force: true });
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
