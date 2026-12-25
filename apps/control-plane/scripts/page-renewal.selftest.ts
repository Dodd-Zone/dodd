// @selftest react-server
// The dashboard's side of a page that Dodd makes anew: the route of Refresh and of the setting (app/api/projects/[key]/pages/[id]), what the
// tab and Settings read, and the words of Review. The run itself: packages/project-context/src/page-renew.selftest.ts.
//
//   node --conditions=react-server --import tsx scripts/page-renewal.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "dodd-page-renewal-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_ALLOW_REMOTE_WRITES", "DODD_TRUSTED_HOSTS"]) delete process.env[key];
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};
const PAGE = "content/projects/atlas/reports/weekly.html", MACHINE = ".dodd/machine.yaml", GROUP = "view:ATLAS/page/missions";
let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  put("dodd.config.yaml", "moduleRoots: []\n");
  // Its id is one of Dodd's own tabs by now, so the tab is "missions-page"; the setting and the approval keep the id of project.yaml.
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas\nui:\n  nav:\n    - { id: missions, label: Weekly, path: reports/weekly.html, renew: { run: ops/build.mjs } }\n    - { id: plain, label: Plain, path: reports/plain.html }\n");
  put("content/projects/atlas/reports/plain.html", "<p>plain</p>");
  put("ops/build.mjs", `import fs from "node:fs"; fs.mkdirSync("content/projects/atlas/reports", { recursive: true }); fs.appendFileSync("${PAGE}", "<p>made</p>"); console.log("made");`);
  const { POST, PUT } = await import("../app/api/projects/[key]/pages/[id]/route");
  const { loadReport, renewedPages } = await import("../app/projects/[key]/tabs/custom/load");
  const { findProject } = await import("../lib/pages/project");
  const { approvalOf, groupName, kindWord } = await import("../lib/activation-view");
  const { heldBack } = await import("../lib/page-renewal");
  const activation = await import("@dodd/activation");
  const waits = () => activation.pendingGroups(workspace).groups.find((g) => g.group === GROUP);
  const approve = () => activation.approveGroup(workspace, { group: GROUP, expectedCurrentDigest: waits()!.current!.digest, expectedApprovedDigest: waits()!.approved?.effectiveDigest ?? null });

  const OWN = { origin: "http://localhost:3000", host: "localhost:3000", "sec-fetch-site": "same-origin" };
  const ask = async (method: "POST" | "PUT", id: string, body?: unknown, headers: Record<string, string> = OWN) => {
    const req = new Request(`http://localhost:3000/api/projects/ATLAS/pages/${id}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const res = await (method === "POST" ? POST : PUT)(req, { params: Promise.resolve({ key: "ATLAS", id }) });
    return { status: res.status, ...((await res.json()) as Record<string, unknown>) } as Record<string, unknown>;
  };
  const report = () => loadReport("ATLAS", "missions-page");
  const row = async () => {
    const found = findProject("ATLAS");
    assert.ok("project" in found);
    return renewedPages(found.project.record);
  };

  await check("before the approval nothing runs, and the page says what it waits for", async () => {
    assert.equal((await report()).renewal!.approval, "paused");
    activation.approveCurrentGroups(workspace, { expected: {} });
    const { renewal, missing } = await report();
    assert.deepEqual([missing, renewal!.page, renewal!.approval, renewal!.every, renewal!.last], [true, "missions", "new", "refresh", null]);
    assert.match(heldBack(renewal!)!.words, /waits for your approval/);
    assert.equal(heldBack(renewal!)!.href, `/review?item=${encodeURIComponent(`activation:${GROUP}`)}`);
    const { status, code } = await ask("POST", "missions");
    assert.deepEqual([status, code, fs.existsSync(at(PAGE))], [409, "not-approved", false]);
  });

  await check("Review names it as a script of a page, not as an app", () => {
    assert.deepEqual([kindWord(GROUP), groupName(GROUP), kindWord("view:ATLAS/app"), groupName("view:ATLAS/app")], ["Page script", "ATLAS/missions", "App", "ATLAS/app"]);
    assert.match(approvalOf(waits()!).effect, /runs exactly the files shown here to renew the page/);
    assert.equal(kindWord("constructor:x"), "");
  });

  await check("only the page's own request starts a run or changes the setting", async () => {
    approve();
    for (const headers of [{ host: OWN.host }, { ...OWN, origin: "http://evil.example" }, { ...OWN, "sec-fetch-site": "cross-site" }, { ...OWN, host: "evil.example", origin: "http://evil.example" }] as Record<string, string>[]) {
      for (const [method, body] of [["POST"], ["PUT", { every: "never", was: "refresh" }]] as const) {
        const { status, code } = await ask(method, "missions", body, headers);
        assert.deepEqual([status, code], [403, "browser-only"]);
      }
    }
    // The switch that opens writes from other computers doesn't open these: a page on a name of its own would match itself.
    process.env.DODD_ALLOW_REMOTE_WRITES = "1";
    try {
      for (const headers of [{ ...OWN, host: "evil.example", origin: "http://evil.example" }, { host: OWN.host }] as Record<string, string>[]) {
        assert.equal((await ask("POST", "missions", undefined, headers)).status, 403);
        assert.equal((await ask("PUT", "missions", { every: "never", was: "refresh" }, headers)).status, 403);
      }
    } finally { delete process.env.DODD_ALLOW_REMOTE_WRITES; }
    assert.deepEqual([fs.existsSync(at(PAGE)), fs.existsSync(at(MACHINE))], [false, false]);
  });

  await check("Refresh makes the page, and the tab has it with the time", async () => {
    const run = await ask("POST", "missions");
    assert.deepEqual([run.status, run.ok, run.output], [200, true, "made"]);
    const { shown, renewal } = await report();
    assert.ok(shown);
    assert.equal(renewal!.last!.renewedAt, run.renewedAt);
    assert.equal(heldBack(renewal!), null);
  });

  await check("a page without the entry has nothing to say of it, and no route", async () => {
    assert.equal((await loadReport("ATLAS", "plain")).renewal, undefined);
    for (const id of ["plain", "gone", "missions-page"]) {
      assert.equal((await ask("POST", id)).status, 404);
      assert.equal((await ask("PUT", id, { every: "never", was: "refresh" })).status, 404);
    }
    assert.equal(fs.existsSync(at(MACHINE)), false);
  });

  await check("the setting is saved for the page, a change from elsewhere is named, and Never refuses a press", async () => {
    assert.deepEqual((await row()).map((p) => p.every), ["refresh"]);
    assert.equal((await ask("PUT", "missions", { every: "sometimes", was: "refresh" })).status, 400);
    assert.equal((await ask("PUT", "missions", { every: "never", was: "refresh" })).status, 200);
    assert.deepEqual((await row()).map((p) => p.every), ["never"]);
    const late = await ask("PUT", "missions", { every: "refresh", was: "refresh" });
    assert.deepEqual([late.status, late.reason], [409, "changed"]);
    const { status, code } = await ask("POST", "missions");
    assert.deepEqual([status, code], [409, "never"]);
    for (const every of [4, 10_081, 7.5, "30", null]) {
      const wrong = await ask("PUT", "missions", { every, was: "never" });
      assert.deepEqual([wrong.status, wrong.error], [400, "The minutes are a whole number from 5 to 10080."], String(every));
    }
    assert.equal((await ask("PUT", "missions", { every: 30, was: "never" })).status, 200);
    assert.deepEqual((await row()).map((p) => p.every), [30]);
    assert.equal((await ask("POST", "missions")).status, 200, "Refresh works beside the minutes");
  });

  await check("a damaged setting is named and can be chosen again; a file that can't be read stays as it is", async () => {
    put(MACHINE, "version: 1\npages:\n  ATLAS:\n    missions: sometimes\n");
    const [damaged] = await row();
    assert.equal(damaged!.every, null);
    assert.match(damaged!.problem!, /can't be used/);
    assert.equal((await ask("PUT", "missions", { every: "refresh", was: null })).status, 200);
    put(MACHINE, "version: [\n");
    assert.equal((await ask("PUT", "missions", { every: "never", was: null })).status, 422);
    assert.equal(fs.readFileSync(at(MACHINE), "utf8"), "version: [\n");
    fs.rmSync(at(MACHINE));
  });

  await check("a changed script is said on the page and doesn't run", async () => {
    fs.appendFileSync(at("ops/build.mjs"), "\n// more\n");
    assert.match(heldBack((await report()).renewal!)!.words, /was changed.*approve it again/);
    assert.equal((await ask("POST", "missions")).status, 409);
    fs.rmSync(at("ops/build.mjs"));
    assert.match(heldBack((await report()).renewal!)!.words, /can't run: a file it names isn't there/);
  });
  console.log(`page renewal: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
