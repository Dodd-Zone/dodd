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
import { installContractPack } from "../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs";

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
  assert.match((await loadPackPage("fx-mail", "never")).error?.reason ?? "", /does not have it any more/);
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
