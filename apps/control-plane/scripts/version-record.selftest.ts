// @selftest react-server
// One row of System > Versions and updates with everything about it (lib/pages/version.ts), over a made-up workspace:
//   - every kind of row: the core, a pack that runs, one that is off, one that does not fit this core, one that is not loaded, none;
//   - a pack has its own settings only, and of its secrets the names and no value;
//   - the list and the open row say the same, and the list sends neither a folder nor a setting;
//   - of two packs with one name, each address opens its own;
//   - a pack that moduleRoots names through a link is one pack, with everything it holds.
// Each source broken once is in versions-sources.selftest.ts, the browser in e2e/specs/36-versions-list.spec.mjs.
//   node --conditions=react-server --import tsx scripts/version-record.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire, registerHooks } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { InstallStatus } from "../lib/data/install";
import type { loadVersion as Load } from "../lib/pages/version";
import type { loadVersionsPage as LoadPage } from "../lib/pages/versions";
// @ts-expect-error plain ESM fixture without type declarations
import { CONTRACT_PACK_ID, installContractPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const fx = installContractPack("dodd-version-record-");
const ws: string = fx.ws;
const prior = process.env.DODD_HOME;
const VALUE = "made-up-value-that-stays-in-the-env-file";
let loadVersion: typeof Load;
let loadVersionsPage: typeof LoadPage;
let close = () => {};

const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
function pack(folder: string, { id = folder, host = ">=0.41.0 <1.0.0", more = "", module = `name: ${folder}\n` } = {}) {
  put(`packs/${folder}/dodd.pack.yaml`, `schema: dodd.pack/1\nid: ${id}\nversion: 1.0.0\npackApi: 1\nhost:\n  core: "${host}"\n${more}`);
  put(`packs/${folder}/modules/${folder}/dodd.module.yaml`, module);
}

before(async () => {
  process.env.DODD_HOME = ws;
  pack("fx-reader", {
    more: "label: Reader\ndescription: Reads a folder and adds `Today` rows.\n",
    module: "name: fx-reader\nrequires:\n  secrets: [FX_READER_TOKEN]\nconfig:\n  folder: { default: notes }\n  limit: { default: 5 }\n",
  });
  pack("fx-plain");
  pack("fx-off");
  pack("fx-ahead", { host: ">=9.0.0" });
  pack("fx-damaged", { module: "name: 5\n" });
  // As an installed release is: its folder has the version in its name, and moduleRoots names a link to it.
  const release = path.join(ws, "releases", "fx-linked@1.0.0");
  put("releases/fx-linked@1.0.0/package.json", '{ "name": "fx-linked", "version": "1.0.0", "private": true }\n');
  put("releases/fx-linked@1.0.0/dodd.pack.yaml", "schema: dodd.pack/1\nid: fx-linked\nversion: 1.0.0\npackApi: 1\nhost:\n  core: \">=0.41.0 <1.0.0\"\ncontributions:\n  - { id: linked-digest, type: job, entry: modules/fx-linked/jobs/linked-digest/config.yaml }\n");
  put("releases/fx-linked@1.0.0/modules/fx-linked/dodd.module.yaml", "name: fx-linked\nconfig:\n  colour: { default: grey }\n");
  fs.cpSync(path.join(ws, "packs", CONTRACT_PACK_ID, "modules", "fx-notes", "jobs", "notes-digest"), path.join(release, "modules", "fx-linked", "jobs", "linked-digest"), { recursive: true });
  const job = path.join(release, "modules", "fx-linked", "jobs", "linked-digest", "config.yaml");
  fs.writeFileSync(job, fs.readFileSync(job, "utf8").replaceAll("notes-digest", "linked-digest"));
  const git = (...args: string[]) => execFileSync("git", ["-C", release, "-c", "user.name=Fixture", "-c", "user.email=fixture", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { stdio: "ignore", windowsHide: true });
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "Release 1.0.0");
  git("tag", "v1.0.0");
  fs.symlinkSync(release, path.join(ws, "packs", "fx-linked"), "junction");
  put(".env", `FX_READER_TOKEN=${VALUE}\n`);
  put("dodd.config.yaml", `moduleRoots:\n${[CONTRACT_PACK_ID, "fx-reader", "fx-plain", "fx-off", "fx-ahead", "fx-damaged", "fx-linked"].map((name) => `  - packs/${name}/modules\n`).join("")}`);
  writeMachineFile(ws, "version: 1\npackOverrides:\n  fx-off: { enabled: false }\n");
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  ({ loadVersion } = await import("../lib/pages/version"));
  ({ loadVersionsPage } = await import("../lib/pages/versions"));
  const { getJobsService } = await import("../lib/jobs");
  close = () => getJobsService().close();
});
after(() => {
  close();
  if (prior === undefined) delete process.env.DODD_HOME;
  else process.env.DODD_HOME = prior;
  try {
    fx.cleanup();
  } catch (err) {
    console.error(`cleanup: ${(err as Error).message}`);
  }
});
const fact = (record: Awaited<ReturnType<typeof Load>>, label: string) => record.release.find((f) => f.label === label)?.value;

test("every row opens, says what the list says, and has its own kind", async () => {
  const page = await loadVersionsPage();
  assert.equal(page.error, undefined);
  const kinds: Record<string, string> = {};
  for (const row of page.rows) {
    const record = await loadVersion(row.id);
    assert.equal(record.error, undefined, row.id);
    assert.deepEqual(record.row, row, `${row.id}: the same as in the list`);
    kinds[row.id] = record.kind;
  }
  assert.deepEqual(kinds, { core: "core", [CONTRACT_PACK_ID]: "pack", "fx-reader": "pack", "fx-plain": "pack", "fx-off": "off", "fx-ahead": "held", "fx-damaged": "unread", "fx-linked": "pack" });
  const sent = JSON.stringify(page);
  for (const text of [path.basename(ws), "FX_READER_TOKEN", "fx-reader/modules"]) assert.ok(!sent.includes(text), `the list does not send ${text}`);
});

test("a pack that runs: what it says of itself, its pages, jobs, settings and the names of its secrets", async () => {
  const notes = await loadVersion(CONTRACT_PACK_ID);
  assert.deepEqual(notes.pages.map((p) => p.href), [`/packs/${CONTRACT_PACK_ID}/notes`]);
  assert.deepEqual(notes.jobs?.map((j) => [j.name, j.last]), [["notes-digest", null]]);
  assert.equal(fact(notes, "Installed"), "1.0.0");
  assert.equal(fact(notes, "Code"), "Not a release");

  const reader = await loadVersion("fx-reader");
  assert.equal(reader.row.name, "Reader");
  assert.equal(reader.description, "Reads a folder and adds `Today` rows.");
  assert.deepEqual(reader.modules, [{ name: "fx-reader", secrets: ["FX_READER_TOKEN"], config: [{ name: "folder", value: "notes" }, { name: "limit", value: "5" }] }]);
  assert.deepEqual([reader.jobs, reader.pages, reader.partial], [[], [], []]);
  assert.ok(!JSON.stringify(reader).includes(VALUE), "never the value of a secret");
  const plain = JSON.stringify(await loadVersion("fx-plain"));
  for (const other of ["FX_READER_TOKEN", "limit", "notes-digest"]) assert.ok(!plain.includes(other), `nothing of another pack: ${other}`);
});

test("a page that its pack doesn't name is listed once, and by its id only where that is one", async () => {
  const settings = fs.readFileSync(path.join(ws, "dodd.config.yaml"), "utf8");
  const listed = async (root: string, ...ids: string[]) => {
    put(`${root}/fx-plain/dodd.module.yaml`, `name: fx-plain\ncontributes:\n  pages:\n${ids.map((id) => `    - { id: ${JSON.stringify(id)}, label: Start }\n`).join("")}`);
    put("dodd.config.yaml", settings.replace("packs/fx-plain/modules", root));
    const page = await loadVersionsPage();
    assert.ok(!JSON.stringify([page, await loadVersion("fx-plain")]).includes("made-up:id"));
    return page.install!.alerts.find((a) => a.key === "packs")!.sources!.filter((s) => s.name.startsWith("fx-plain"));
  };
  const hidden = { name: "fx-plain: a page whose id can't be shown", reason: "module 'fx-plain' in pack 'fx-plain': a page whose id can't be shown is not a page contribution in dodd.pack.yaml; it is not loaded" };
  try {
    // In the second folder dodd.pack.yaml is there, too, so both lists that the page joins have the problem.
    for (const root of ["packs/fx-plain/modules", "packs/fx-plain"]) {
      assert.deepEqual((await listed(root, "start")).map((s) => s.name), ["fx-plain page 'start'"], root);
      assert.deepEqual(await listed(root, "a made-up:id"), [hidden], root);
      assert.deepEqual(await listed(root, "a made-up:id", "b made-up:id"), [hidden, hidden], `${root}: two of them stay two`);
    }
  } finally {
    put("dodd.config.yaml", settings);
    put("packs/fx-plain/modules/fx-plain/dodd.module.yaml", "name: fx-plain\n");
    fs.rmSync(path.join(ws, "packs", "fx-plain", "fx-plain"), { recursive: true, force: true });
  }
});

test("the newest run of the release check is part of the state, in the list and in the open row alike", async () => {
  const { getJobsService } = await import("../lib/jobs");
  const store = getJobsService().store;
  const checkedAt = new Date(Date.now() - 3_600_000).toISOString();
  put(".dodd/cache/updates/release-check.json", JSON.stringify({ checkedAt, repos: [{ kind: "pack", name: "fx-linked", current: "1.0.0", latest: "1.0.0", newer: [], atTag: "1.0.0", fetchError: null }] }));
  const both = async () => {
    const listed = (await loadVersionsPage()).rows.find((r) => r.id === "fx-linked")!;
    const open = (await loadVersion("fx-linked")).row;
    assert.deepEqual(open, listed);
    return [listed.state.label, listed.checking ?? false];
  };
  assert.deepEqual(await both(), ["Up to date", false]);
  const failed = store.startRun({ jobName: "release-check", trigger: "manual" });
  assert.deepEqual(await both(), ["Up to date", true], "while it runs, the last known state stays");
  store.finishRun(failed, { status: "failed", error: "made up" });
  assert.deepEqual(await both(), ["Not known", false]);
  // A run that was refused because another job held the lock never ran.
  store.recordBusyRefusal({ jobName: "release-check", trigger: "manual" });
  assert.deepEqual(await both(), ["Not known", false]);
  const good = store.startRun({ jobName: "release-check", trigger: "manual" });
  store.finishRun(good, { status: "success" });
  store.recordBusyRefusal({ jobName: "release-check", trigger: "manual" });
  assert.deepEqual(await both(), ["Up to date", false]);
  fs.rmSync(path.join(ws, ".dodd", "cache", "updates", "release-check.json"));
});

test("a pack whose .git can't be read is not said to be no release checkout", async () => {
  const git = path.join(ws, "packs", "fx-plain", ".git");
  put("packs/fx-plain/package.json", '{ "name": "fx-plain", "version": "1.0.0" }\n');
  assert.equal(fact(await loadVersion("fx-plain"), "Updates"), "Not by Dodd: its folder is not a release checkout");
  fs.writeFileSync(git, "gitdir: nowhere\n");
  try {
    const record = await loadVersion("fx-plain");
    assert.deepEqual([fact(record, "Code"), fact(record, "Updates")], ["Not known", "Not known"]);
  } finally {
    fs.rmSync(git);
    fs.rmSync(path.join(ws, "packs", "fx-plain", "package.json"));
  }
});

test("a pack behind a link is one row, and its address opens what it holds", async () => {
  const { rows } = await loadVersionsPage();
  assert.deepEqual(rows.filter((r) => r.id.startsWith("fx-linked")).map((r) => [r.id, r.installed]), [["fx-linked", "1.0.0"]]);
  const linked = await loadVersion("fx-linked");
  assert.deepEqual([linked.kind, linked.jobs?.map((j) => j.name), linked.modules.map((m) => m.config)], ["pack", ["linked-digest"], [[{ name: "colour", value: "grey" }]]]);
  assert.match(fact(linked, "Code") ?? "", /^At v1\.0\.0, no local changes$/);
  assert.deepEqual([linked.packId, linked.partial], ["fx-linked", []]);
});

test("a pack that does not run says why, and keeps its folder and its version", async () => {
  const off = await loadVersion("fx-off");
  assert.deepEqual([off.pages, off.jobs, off.modules], [[], [], []]);
  assert.equal(path.basename(off.dir!), "fx-off");
  const ahead = await loadVersion("fx-ahead");
  assert.match(ahead.why ?? "", /^It is made for core 9\.0\.0 or newer, and this is \d+\.\d+\.\d+\.$/);
  assert.equal(ahead.why, `${ahead.row.reasons.join(". ")}.`, "in the words of its row");
  assert.match(ahead.words[0]!.reason, /outside the tested range >=9\.0\.0/, "and those of the check");
  assert.deepEqual([off.why, off.words], [null, []], "the owner turned it off, and that is all");
  const damaged = await loadVersion("fx-damaged");
  assert.equal(damaged.why, "Something in it can't be used, and Details says what.");
  assert.match(JSON.stringify(damaged.words), /fx-damaged/);
  assert.equal(damaged.row.reasons[0], "What it holds is not loaded", "in its row too");
  assert.ok(!off.row.reasons.concat(ahead.row.reasons).includes("What it holds is not loaded"), "those that do not run say why instead");
  for (const record of [off, ahead, damaged]) assert.equal(fact(record, "Installed"), "1.0.0");
  assert.ok(!JSON.stringify([ahead.why, ahead.words, damaged.why, damaged.words]).includes(path.basename(ws)), "without the folders of this PC");
});

test("the core, and one that is not there", async () => {
  const core = await loadVersion("core");
  assert.equal(core.dir, null);
  assert.ok(fact(core, "Installed"));
  assert.equal(fact(core, "Newest release"), "Not checked yet");
  for (const id of ["never-there", "", "../core", "__proto__"]) assert.equal((await loadVersion(id)).missing, true, `${id} is not installed`);
});

test("the release of the core: a release folder, a checkout and the development copy", async () => {
  const { coreCheckout, coreRelease } = await import("../lib/pages/version");
  const { placedRows } = await import("../lib/version-rows");
  const said = (over: Partial<InstallStatus>) => {
    const s = { version: "0.65.0", instance: null, layout: "versions", branch: null, behind: null, ahead: null, newerRelease: null, uncommitted: 0, migrations: [], packProblems: [], packNotes: [], packs: [], atTag: "0.65.0", lastCheck: null, lastUpdate: null, lastCliUpgrade: null, staging: false, ...over } as unknown as InstallStatus;
    return Object.fromEntries([...coreRelease(placedRows(s, [])[0]!.row, s), ...coreCheckout(s)].filter((f) => f.value !== null).map((f) => [f.label, f.value]));
  };
  assert.deepEqual(said({}), { Installed: "0.65.0", "Newest release": "Not checked yet", Code: "At v0.65.0, no local changes" }, "a release folder has no branch and no commits");
  const checkout = said({ layout: "single", branch: "main", ahead: 2, behind: 1, uncommitted: 3, atTag: null, instance: { name: "desk", kind: "personal" } as InstallStatus["instance"] });
  assert.deepEqual([checkout.Branch, checkout.Commits, checkout.Instance], ["main", "2 commits ahead of origin/main, 1 commit behind it", "desk (personal)"]);
  assert.match(checkout.Code!, /3 local changes$/);
  assert.equal(said({ staging: true }).Code, "The development copy");
  assert.equal(said({ uncommitted: null }).Code, "At v0.65.0, local changes not known", "never \"no local changes\"");
  assert.equal(said({ atTag: null, uncommitted: null }).Code, "Not at a release tag, local changes not known");
  assert.equal(said({ atTag: null, headUnread: true }).Code, "Release tag not known", "tags that can't be listed are not \"no release\"");
});

test("the origin of the core: as the installer wrote it down, and nothing better", async () => {
  const { releaseProof } = await import("../lib/data/install");
  const { coreRelease, proofText } = await import("../lib/pages/version");
  const { placedRows } = await import("../lib/version-rows");
  const read = (receipt?: string) => {
    const dir = fs.mkdtempSync(path.join(ws, "core-"));
    if (receipt !== undefined) fs.writeFileSync(path.join(dir, ".dodd-release-receipt.json"), receipt);
    return proofText(releaseProof(dir));
  };
  const said = (result: unknown, source = "github", reason?: unknown) => read(JSON.stringify({ source, attestation: { policy: "advisory", result, reason } }));
  assert.equal(said("verified"), "Checked: Dodd's release workflow built it");
  assert.equal(said("listed"), "On GitHub's list of Dodd's builds. The signature was not checked");
  assert.equal(said("not-checked"), "Not checked");
  assert.equal(said("not-checked", "folder", "offline source (--from)"), "Not checked: installed from files on this computer");
  const gh = "gh is not signed in (gh auth login)";
  assert.equal(said("not-checked", "github", gh), "Not checked: the GitHub CLI (gh) was missing, too old or not signed in");
  assert.equal(said("not-checked", "github", `${gh}; GitHub lists its attestations in a form not known here`), "Not checked: GitHub answered in a form that this version does not know");
  for (const other of ["<b>words of a later version</b>", 5, null]) assert.equal(said("not-checked", "github", other), "Not checked", "a reason that is not known is not shown");
  assert.equal(said("verified", "github", gh), "Checked: Dodd's release workflow built it");
  // The reasons stand in another file: these are its words.
  const fetcher = fs.readFileSync(new URL("../../../ops/scripts/lib/release-fetch.mjs", import.meta.url), "utf8");
  const reasons = [...fetcher.matchAll(/result: 'not-checked', reason: '([^']+)'/g)].map((m) => m[1]!);
  assert.ok(reasons.length >= 5);
  for (const reason of reasons) assert.notEqual(said("not-checked", reason.startsWith("offline") ? "folder" : "github", reason), "Not checked", reason);
  for (const text of [read(), read("{"), read("null"), read("{}"), said("Verified"), said("failed"), said(["verified"])]) assert.equal(text, "Not known");
  const s = { version: "0.67.0", layout: "versions", uncommitted: 0, packs: [], atTag: "0.67.0", lastCheck: null, staging: false } as unknown as InstallStatus;
  const origin = (over: Partial<InstallStatus>) => coreRelease(placedRows(s, [])[0]!.row, { ...s, ...over }).find((f) => f.label === "Origin")?.value;
  assert.equal(origin({ proof: { result: "listed" } }), "On GitHub's list of Dodd's builds. The signature was not checked");
  assert.equal(origin({}), null, "a checkout came through git, so there is nothing to say");
});

test("the origin comes from the receipt in the folder of the installed core", async () => {
  const { coreRelease } = await import("../lib/pages/version");
  const { placedRows } = await import("../lib/version-rows");
  // The same code, with the folder of a made-up release for its core.
  const root = path.join(ws, "installed-core");
  put("installed-core/package.json", '{ "name": "dodd", "version": "0.67.0", "private": true }\n');
  put("installed-core/dodd-release.json", "{}\n");
  const config = createRequire(import.meta.url).cache[fileURLToPath(new URL("../lib/config.ts", import.meta.url))]!;
  const own = config.exports as object;
  config.exports = { ...own, ROOT: root };
  try {
    const { getInstallStatus }: typeof import("../lib/data/install") = await import("../lib/data/install" + ".ts?installed-core");
    const origin = async (receipt?: object) => {
      if (receipt) put("installed-core/.dodd-release-receipt.json", JSON.stringify(receipt));
      const s = await getInstallStatus({ withMigrations: false });
      assert.equal(s.version, "0.67.0");
      return coreRelease(placedRows(s, [])[0]!.row, s).find((f) => f.label === "Origin")?.value;
    };
    assert.equal(await origin(), "Not known", "a release without a receipt");
    assert.equal(await origin({ source: "github", attestation: { result: "verified" } }), "Checked: Dodd's release workflow built it");
    put("installed-core/.git", "gitdir: somewhere\n");
    assert.equal(await origin(), null, "a folder with git is no release artifact");
  } finally {
    config.exports = own;
  }
});

test("two packs with one name: each address opens its own folder", async () => {
  const { placedRows } = await import("../lib/version-rows");
  const { placeOf } = await import("../lib/pages/versions");
  const state = (dir: string) => ({ id: "same", version: "1.0.0", state: "active" as const, reasons: [], modules: [], dir, override: null, switchable: false, switchBlocked: null });
  const placed = placedRows(null, [state("/packs/one"), state("/packs/two")]);
  assert.deepEqual(["same", "same-2", "core"].map((id) => placeOf(placed, id)?.dir), ["/packs/one", "/packs/two", null]);
  const facts = Object.fromEntries([["/packs/one", 2], ["/packs/two", 5]].map(([dir, jobs]) => [dir, { pages: 0, jobs: jobs as number, jobsOn: 1, jobsUnread: 0 }]));
  assert.deepEqual(placedRows(null, [state("/packs/one"), state("/packs/two")], [{ id: "same", dir: "/packs/one", version: "1.0.0" }, { id: "same", dir: "/packs/two", version: "1.0.0" }], facts).slice(1).map((p) => p.row.facts), ["1 of 2 jobs on", "1 of 5 jobs on"], "each with its own jobs");
  // One whose manifest can't be read has its folder's name for an id; the name of its repository leads to it as well.
  const row = { ...placed[1]!.row, id: "folder-name", repo: "tool-repo" };
  assert.equal(placeOf([{ ...placed[1]!, row }], "tool-repo")?.row.id, "folder-name");
});
