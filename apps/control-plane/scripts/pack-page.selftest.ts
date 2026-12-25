// @selftest react-server
// The pages that packs bring (lib/pages/pack-page.ts), over a made-up workspace:
//   - around a page stand its name, its pack and every page of that pack; a page or a pack that is not there has nothing;
//   - a page that the pack writes: not written yet, written, damaged, and right again;
//   - a page of sources: its rows, a source that fails, one of two that is not installed, and none that is; no two of these look the same;
//   - the pack's open row names its cards for the old start page, and that of another pack has none.
// The file itself is in pack-snapshot.selftest.ts, the browser in e2e/specs/42-pack-pages.spec.mjs.
//   node --conditions=react-server --import tsx scripts/pack-page.selftest.ts   (from apps/control-plane)
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import type { loadPackPage as Load, packPage as Around } from "../lib/pages/pack-page";
import type { loadVersion as LoadVersion } from "../lib/pages/version";
// @ts-expect-error plain ESM fixture without type declarations
import { installContractPack, writeMachineFile } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

const fx = installContractPack("dodd-pack-page-");
const ws: string = fx.ws;
const prior = process.env.DODD_HOME;
let loadPackPage: typeof Load;
let packPage: typeof Around;
let loadVersion: typeof LoadVersion;
let close = () => {};

const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), text);
};
function pack(id: string, module: string, more = "") {
  put(`packs/${id}/dodd.pack.yaml`, `schema: dodd.pack/1\nid: ${id}\nversion: 1.0.0\npackApi: 1\nhost:\n  core: ">=0.41.0 <1.0.0"\n${more}`);
  put(`packs/${id}/modules/${id}/dodd.module.yaml`, `name: ${id}\n${module}`);
}
const SNAPSHOT = ".dodd/cache/pack-pages/fx-mail/today.json";

before(async () => {
  process.env.DODD_HOME = ws;
  pack("fx-mail", `contributes:
  inbound:
    - { id: fx-letters, label: Letters, reader: rows-file, renderer: github, cache: fx-letters.json }
    - { id: fx-torn, label: Torn, reader: rows-file, renderer: github, cache: fx-torn.json }
  overview:
    - { id: fx-card, title: Letters today, tile: upcoming, source: fx-letters }
  pages:
    - { id: today, label: Mail today, description: What arrived., snapshot: true, today: true, order: 1 }
    - { id: letters, label: All letters, sources: [fx-letters, fx-torn], order: 2 }
    - { id: half, label: Half, sources: [fx-letters, fx-gone], order: 3 }
    - { id: none, label: None, sources: [fx-gone], order: 4 }
`, `label: Mail
contributions:
${["today", "letters", "half", "none"].map((id) => `  - { id: ${id}, type: page, entry: modules/fx-mail/dodd.module.yaml }\n`).join("")}`);
  pack("fx-plain", "");
  put(".dodd/cache/fx-letters.json", JSON.stringify({ fetchedAt: new Date().toISOString(), rows: [] }));
  put(".dodd/cache/fx-torn.json", "{");
  put("dodd.config.yaml", "moduleRoots:\n  - packs/fx-mail/modules\n  - packs/fx-plain/modules\n");
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  ({ loadPackPage, packPage } = await import("../lib/pages/pack-page"));
  ({ loadVersion } = await import("../lib/pages/version"));
  const { getJobsService } = await import("../lib/jobs");
  close = () => getJobsService().close();
});
after(() => {
  close();
  if (prior === undefined) delete process.env.DODD_HOME;
  else process.env.DODD_HOME = prior;
  fx.cleanup();
});

test("around a page: its name, its pack and every page of that pack", () => {
  const around = packPage("fx-mail", "today");
  assert.deepEqual([around?.label, around?.description, around?.pack], ["Mail today", "What arrived.", { id: "fx-mail", label: "Mail" }]);
  assert.deepEqual(around?.pages.map((p) => p.href), ["today", "letters", "half", "none"].map((id) => `/packs/fx-mail/${id}`));
  assert.equal(packPage("fx-mail", "letters")?.description, null);
  for (const [id, page] of [["fx-mail", "never"], ["never", "today"], ["fx-plain", "today"], ["", ""], ["__proto__", "x"]]) assert.equal(packPage(id!, page!), null, `/packs/${id}/${page}`);
});

test("a page that the pack writes: not yet, written, damaged, and right again", async () => {
  const none = await loadPackPage("fx-mail", "today");
  assert.deepEqual([none.own, none.snapshot, none.error], [true, null, undefined]);
  put(SNAPSHOT, JSON.stringify({ html: "<p>Three letters</p>" }));
  const written = await loadPackPage("fx-mail", "today");
  assert.equal(written.snapshot?.html, "<p>Three letters</p>");
  assert.ok(Math.abs(Date.parse(written.snapshot!.at) - Date.now()) < 60_000, "when the pack wrote it");
  put(SNAPSHOT, "{");
  const damaged = await loadPackPage("fx-mail", "today");
  assert.match(damaged.error?.reason ?? "", /damaged/);
  assert.equal(damaged.own, false, "nothing that reads as \"not written yet\"");
  put(SNAPSHOT, JSON.stringify({ html: "" }));
  assert.equal((await loadPackPage("fx-mail", "today")).snapshot?.html, "");
});

test("a page of sources: one that fails is named beside the others, and one that is not installed is not a failure", async () => {
  const letters = await loadPackPage("fx-mail", "letters");
  assert.deepEqual(letters.sources.map((s) => [s.tab.label, Boolean(s.error)]), [["Letters", false], ["Torn", true]]);
  assert.deepEqual([letters.partial, letters.absent], [[], []]);
  const half = await loadPackPage("fx-mail", "half");
  assert.deepEqual([half.sources.length, half.absent, half.partial.map((p) => p.name)], [1, ["fx-gone"], ["fx-gone"]]);
  const none = await loadPackPage("fx-mail", "none");
  assert.deepEqual([none.sources, none.absent, none.own, none.error], [[], ["fx-gone"], false, undefined]);
  assert.equal(none.why.kind, "not installed");
  assert.match((await loadPackPage("fx-mail", "never")).error?.reason ?? "", /does not have it any more/);
  assert.equal(letters.sources[1]!.error, "The cache file is not valid JSON.", "without what the parser quotes");
});

test("\"not installed\" is said only when everything that could have the source was read, and runs", async () => {
  const { recheckContributions } = await import("../lib/data/contributions");
  const none = async () => {
    recheckContributions();
    const { absent, why, partial, error } = await loadPackPage("fx-mail", "none");
    assert.deepEqual([absent, error, partial[0]!.reason], [["fx-gone"], undefined, why.reason]);
    return why;
  };
  const installed = await none();
  assert.deepEqual(installed, { kind: "not installed", reason: "No module that is installed has this source." });
  const more = "packs/fx-mail/modules/fx-more";
  const manifest = path.join(ws, more, "dodd.module.yaml");
  const broken: [string, () => void][] = [
    ["a file that is no YAML", () => put(`${more}/dodd.module.yaml`, "name: fx-more\ncontributes: { inbound: [\n")],
    ["a declaration that is not valid", () => put(`${more}/dodd.module.yaml`, "name: fx-more\ncontributes:\n  inbound:\n    - { id: fx-gone, reader: nobody-knows-it }\n")],
  ];
  // Windows and the administrator read a file without the right to do so.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    broken.push(["a file that may not be read", () => { put(`${more}/dodd.module.yaml`, "name: fx-more\n"); fs.chmodSync(manifest, 0); }]);
    broken.push(["a folder that may not be opened", () => { put(`${more}/dodd.module.yaml`, "name: fx-more\n"); fs.chmodSync(path.dirname(manifest), 0); }]);
  }
  for (const [name, damage] of broken) {
    try {
      damage();
      const why = await none();
      assert.equal(why.kind, "unread", name);
      assert.match(why.reason, /^Whether a module here has it is not known: /, name);
    } finally {
      fs.chmodSync(path.dirname(manifest), 0o700);
      fs.rmSync(path.join(ws, more), { recursive: true });
    }
    assert.deepEqual(await none(), installed, `${name}: right again after the repair`);
  }
  const machine = path.join(ws, ".dodd/machine.yaml");
  try {
    writeMachineFile(ws, "version: 1\npackOverrides:\n  fx-plain: { enabled: false }\n");
    assert.deepEqual(await none(), { kind: "off", reason: "No module that runs here has this source. It may be in a pack that doesn't run: fx-plain." });
  } finally {
    fs.rmSync(machine);
  }
  assert.deepEqual(await none(), installed, "and when it is on again");
});

test("no folder of this PC stands in what a source says", async (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) return t.skip("every file can be read here");
  const file = path.join(ws, ".dodd/cache/fx-letters.json");
  fs.chmodSync(file, 0);
  try {
    const [letters] = (await loadPackPage("fx-mail", "letters")).sources;
    assert.match(letters!.error ?? "", /EACCES/);
    assert.match(letters!.todo ?? "", /^Allow Dodd to open its cache file/);
    assert.ok(!letters!.error!.includes(ws), letters!.error!);
  } finally {
    fs.chmodSync(file, 0o600);
  }
});

test("a cache in a folder that is closed is not one that was never fetched", async () => {
  const cache = path.join(ws, ".dodd/cache"), aside = path.join(ws, ".dodd/cache-aside");
  const letters = async () => (await loadPackPage("fx-mail", "letters")).sources[0]!;
  fs.renameSync(cache, aside);
  try {
    assert.deepEqual([(await letters()).unfetched, (await letters()).failed], [true, true], "no folder: nothing was fetched yet");
    fs.writeFileSync(cache, "a file where the folder belongs");
    const shut = await letters();
    assert.deepEqual([shut.unfetched, shut.failed, shut.error, shut.todo], [false, true, "The cache file, or a folder it is in, can't be opened.", "Allow Dodd to open its cache file and the folder it is in"]);
  } finally {
    fs.rmSync(cache, { force: true });
    fs.renameSync(aside, cache);
  }
});

test("nor in what its fetcher said about the last try", async () => {
  const status = ".dodd/cache/fx-letters.status.json";
  const said = async (reason: unknown) => {
    put(status, JSON.stringify({ state: "failed", at: new Date().toISOString(), reason }));
    return (await loadPackPage("fx-mail", "letters")).sources[0]!.freshness?.text ?? "";
  };
  try {
    const place = await said(`cannot open ${path.join(ws, "secrets", "mail.txt")}`);
    assert.match(place, /last fetch failed .+: cannot open the workspace/);
    assert.ok(!place.includes(ws), place);
    // What a parser says becomes words, and that the fetch failed still stands before them.
    for (const before of ["", "Error: ", "SyntaxError: "]) assert.match(await said(`${before}Unexpected token 'm', "{"a": made-up-words}" is not valid JSON`), /last fetch failed .+: It is not valid JSON\.$/);
    for (const none of [42, ["a"], { a: 1 }, true, null]) assert.match(await said(none), /last fetch failed .+: unknown error$/, "what is no text takes nothing down");
    assert.match(await said("Unexpected text at line 3, column 4"), /last fetch failed .+: It can't be read at line 3, column 4\.$/);
  } finally {
    fs.rmSync(path.join(ws, status));
  }
});

test("a page that is not there is told from one that nobody could read", async () => {
  assert.equal((await loadVersion("fx-mail")).pagesUnread, false);
  put(".dodd/cache/updates/release-check.json", "{");
  assert.equal((await loadVersion("fx-mail")).pagesUnread, false, "the release check names no page");
  fs.rmSync(path.join(process.env.DODD_HOME!, ".dodd/cache/updates/release-check.json"));
  const manifest = path.join(process.env.DODD_HOME!, "packs/fx-mail/modules/fx-more/dodd.module.yaml");
  fs.mkdirSync(path.dirname(manifest), { recursive: true });
  fs.writeFileSync(manifest, "name: fx-more\ncontributes: { pages: [\n");
  try {
    const open = await loadVersion("fx-mail");
    assert.deepEqual([open.kind, open.pagesUnread], ["pack", true], "its other module could bring one more page");
  } finally {
    fs.rmSync(path.dirname(manifest), { recursive: true });
  }
});

test("the open row of a pack names its cards for the old start page", async () => {
  assert.deepEqual((await loadVersion("fx-mail")).cards, ["Letters today", "Mail today"]);
  for (const id of ["fx-plain", "core"]) assert.deepEqual((await loadVersion(id)).cards, [], id);
});

test("a pack whose row can have no Update is not said to update alone", async () => {
  const said = (await loadVersion("fx-plain")).release.find((d) => d.label === "Updates")?.value;
  assert.equal(said, "Not by Dodd: its folder is not a release checkout");
});
