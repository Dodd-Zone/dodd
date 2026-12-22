// @selftest react-server
// Self-test: provider attention lists and task chips, through a fixture pack in a
// temporary workspace (an invented "fixture" feed; no real workspace is read).
//   - attention may return several items, each with its own key: Today lists up to
//     ATTENTION_SHOWN with their reasons and one "N more" row that links to the pack
//     page listing the source and carries the most severe hidden severity;
//   - a list item without a key, or a repeated key, is a failed check, not a crash;
//   - taskChips: chips for the tasks asked about, at most three each; chips for a
//     task not asked about are dropped; a provider that answers badly adds none;
//   - with the pack turned off: no rows, no chips, no error.
// Run: node --conditions=react-server --import tsx scripts/provider-extensions.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import type { Task } from "@dodd/tasks";

async function main() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-provider-ext-"));
  process.env.DODD_HOME = workspace;
  let now = Date.now();
  const clock = mock.method(Date, "now", () => now);
  try {
    const { contributions } = await import("../lib/data/contributions");
    const { buildInboundFeed } = await import("../lib/data/inbound");
    const { buildAttention, ATTENTION_SHOWN } = await import("../lib/data/attention");
    const { taskChipsFor } = await import("../lib/data/task-chips");
    const tasks = [{ id: "T-0001", status: "todo", title: "One" }, { id: "T-0002", status: "todo", title: "Two" }] as unknown as Task[];
    const attentionNow = async () => buildAttention({
      jobs: [], reports: [], inbound: await buildInboundFeed(), ci: null, rules: contributions().attention,
    }).filter((item) => item.source === "fixture-feed" || item.source === "fixture");

    // Core only: no provider, no chips, no rows.
    assert.deepEqual(taskChipsFor(tasks), {}, "core only: no task chips");

    const pack = path.join(workspace, "fixture-pack");
    fs.mkdirSync(path.join(pack, "modules/fixture"), { recursive: true });
    fs.mkdirSync(path.join(pack, "dist"), { recursive: true });
    fs.writeFileSync(path.join(pack, "package.json"), '{"name":"fixture-pack"}');
    const provider = (mode: string) => [
      "exports.version = 1;",
      "exports.createDashboardProvider = () => ({",
      "readSource: async () => ({ rows: [{ key: 'a', type: 'item', source: 'fixture-feed', srcLabel: 'Fixture' }], cached: false }),",
      "cachedSource: () => null,",
      `attention: () => ${mode === "nokey"
        ? "[{ severity: 'notice', title: 'x', reason: 'y', href: '/x' }, { severity: 'notice', title: 'x', reason: 'y', href: '/x' }]"
        : "Array.from({ length: 25 }, (_, i) => ({ key: i === 0 ? 'more' : 'item-' + i, severity: i === 24 ? 'critical' : i === 23 ? 'attention' : 'notice', title: 'Item ' + i, reason: 'Reason ' + i, href: '/fixture/' + i }))"},`,
      `taskChips: (tasks) => ${mode === "badchips"
        ? "({ 'T-0001': [1, 2, 3, 4].map((n) => ({ label: 'c' + n })) })"
        : "({ 'T-0001': [{ label: 'Ready', tone: 'ok' }, { label: 'Pinned', icon: 'pin' }], 'T-0002': [{ label: 'Late', tone: 'warn' }], 'T-9999': [{ label: 'Never asked' }], asked: [{ label: String(tasks.length) }] })"},`,
      "});",
    ].join("\n");
    fs.writeFileSync(path.join(pack, "dist/provider.cjs"), provider("list"));
    fs.writeFileSync(path.join(pack, "dodd.pack.yaml"), [
      "schema: dodd.pack/1", "id: fixture-pack", "version: 1.0.0", "packApi: 1", 'host: { core: ">=0.41.0 <1.0.0" }',
      "contributions:", "  - { id: feed-provider, type: provider, entry: dist/provider.cjs }", "  - { id: feed, type: page, entry: modules/fixture/dodd.module.yaml }", "",
    ].join("\n"));
    fs.writeFileSync(path.join(pack, "modules/fixture/dodd.module.yaml"), JSON.stringify({
      name: "fixture",
      dashboardProvider: { version: 1, entry: "../../dist/provider.cjs" },
      contributes: {
        inbound: [{ id: "fixture-feed", label: "Fixture", reader: "provider", renderer: "provider" }],
        attention: [{ id: "items", rule: "provider", source: "fixture-feed" }],
        pages: [{ id: "feed", label: "Feed", sources: ["fixture-feed"] }],
      },
    }));
    fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), JSON.stringify({ moduleRoots: [path.join(pack, "modules")] }));
    now += 3000;
    assert.ok(contributions().providers.fixture, "fixture provider loads");

    const rows = await attentionNow();
    const listed = rows.filter((r) => r.id.startsWith("fixture:items:"));
    assert.equal(listed.length, ATTENTION_SHOWN, `Today lists ${ATTENTION_SHOWN} of 25`);
    assert.ok(listed.some((r) => r.title === "Item 24" && r.severity === "critical") && listed.some((r) => r.title === "Item 23"), "the most severe items are among those listed");
    assert.ok(listed.every((r) => r.reason.startsWith("Reason ")), "each row keeps its reason");
    const more = rows.find((r) => r.id === "fixture:items#more");
    assert.ok(rows.some((r) => r.id === "fixture:items:more" && r.title === "Item 0"), "a provider item keyed \"more\" keeps its own id");
    assert.ok(more, "one 'more' row");
    assert.equal(more!.title, "5 more from fixture-feed");
    assert.equal(more!.severity, "notice", "the more row carries the most severe hidden severity");
    assert.equal(more!.href, "/packs/fixture-pack/feed", "the more row links to the pack page that lists the source");
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length, "row ids are distinct");

    const chips = taskChipsFor(tasks);
    assert.deepEqual(chips["T-0001"], [{ label: "Ready", tone: "ok" }, { label: "Pinned", icon: "pin" }]);
    assert.deepEqual(chips["T-0002"], [{ label: "Late", tone: "warn" }]);
    assert.ok(!("T-9999" in chips) && !("asked" in chips), "chips for tasks not asked about are dropped");

    // Bad answers: list items without keys; more than three chips for a task.
    const { loadDashboardProvider } = await import("../lib/dashboard-provider");
    const direct = (mode: string) => {
      const file = path.join(pack, "dist", `provider-${mode}.cjs`);
      fs.writeFileSync(file, provider(mode));
      return loadDashboardProvider({ name: "fixture", dir: path.join(pack, "modules/fixture"), root: path.join(pack, "modules"),
        manifest: { name: "fixture", config: {}, requires: { secrets: [], capabilities: [] }, dashboardProvider: { version: 1 as const, entry: `../../dist/provider-${mode}.cjs` } } } as never,
        { workspace, cacheDir: path.join(workspace, ".dodd/cache"), config: {} })!;
    };
    assert.throws(() => direct("nokey").attention!("items", null), /own key/, "list items need distinct keys");
    assert.throws(() => direct("badchips").taskChips!([{ id: "T-0001", status: "todo" }]), /at most 3/, "more than three chips is refused");

    // Turned off: no rows, no chips, no error; data untouched.
    fs.mkdirSync(path.join(workspace, ".dodd"), { recursive: true });
    fs.writeFileSync(path.join(workspace, ".dodd/machine.yaml"), "version: 1\npackOverrides:\n  fixture-pack: { enabled: false }\n");
    now += 3000;
    assert.ok(!contributions().providers.fixture, "disabled: provider not loaded");
    assert.deepEqual(await attentionNow(), [], "disabled: no Today rows");
    assert.deepEqual(taskChipsFor(tasks), {}, "disabled: no task chips");
    console.log("Provider extensions: attention lists with a capped 'more' row, task chips, refusals and the pack gate passed");
  } finally {
    const { getJobsService } = await import("../lib/jobs");
    getJobsService().close();
    clock.mock.restore();
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
