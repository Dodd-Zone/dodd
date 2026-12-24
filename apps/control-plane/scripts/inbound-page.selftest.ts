// @selftest react-server
// Self-test: what the Inbound page and its open record are read from (lib/pages/inbound.ts), over a made-up feed.
//   - a row holds its identity, its title in one line, and a project and a time only where the source gives them;
//   - a source that failed, was read in part, is out of date or was never read is named with its reason, in its group or
//     above the list, never in both, and it is not counted as complete;
//   - a record that no source sends is missing, and one whose source failed is unreadable, not missing;
//   - a record has its address, the time that archiving remembers and what the source's columns and detail say.
// Run: node --conditions=react-server --import tsx scripts/inbound-page.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import os from "node:os";
import path from "node:path";
import type { InboundFeed, InboundRow, SourceResult } from "../lib/data/inbound";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbound-page-"));
process.env.DODD_HOME = root;
delete process.env.DODD_WORKSPACE;

void (async () => {
  try {
    // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
    registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
    const { inboundPageOf, inboundRecordOf } = await import("../lib/pages/inbound");

    const row = (source: string, key: string, more: Partial<InboundRow> = {}): InboundRow => ({ source, srcLabel: source, type: "item", key, id: `${source}:${key}`, title: `Title of ${key}`, ...more });
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const feed = (sources: Record<string, SourceResult>, problems: string[] = []): InboundFeed => ({
      sources,
      all: [],
      problems,
      tabs: Object.keys(sources).map((id) => ({ id, label: id === "mail" ? "Support mail" : id, renderer: "provider", table: sources[id]!.table })),
    });
    const read = (rows: InboundRow[], more: Partial<SourceResult> = {}): SourceResult => ({ rows, cached: true, fetchedAt: hourAgo, ...more });

    // What a row holds.
    const one = inboundPageOf(feed({
      mail: read([
        row("mail", "a", { title: "Line one\nline ‮two", age_iso: hourAgo, meta: { project: "atlas" } }),
        row("mail", "b", { title: "", age_iso: "soon", archived: true }),
        row("mail", "c", { returned: true, decision: { kind: "review-request", label: null } }),
        row("mail", "d", { age_iso: 5 as never, title: "x".repeat(400) }),
      ]),
    }));
    const [a, b, c, d] = one.rows;
    assert.deepEqual([a!.id, a!.title, a!.time, a!.project, a!.state], ["mail:a", "Line one line two", hourAgo, "atlas", "open"]);
    assert.deepEqual([b!.title, b!.time, b!.project, b!.state], ["b", null, null, "archived"], "a row with no title says its key; a time that is no time is none");
    assert.deepEqual([c!.state, c!.decision], ["returned", true]);
    assert.equal(d!.time, null);
    assert.equal(d!.title.length, 300);
    assert.equal(one.sources[0]!.note, "read 1h ago");
    assert.deepEqual([one.sources[0]!.warns, one.sources[0]!.warning, one.sources[0]!.incomplete, one.partial], [false, null, false, []]);

    // Failed with nothing: above the list, with its reason. Failed with rows: in its group. Never both.
    const wrong = inboundPageOf(feed({
      mail: read([], { cached: false, fetchedAt: undefined, error: "The token was refused." }),
      forms: read([row("forms", "f")], { error: "Only some could be read.", detail: "page 2: timed out" }),
      old: read([row("old", "o", { archived: true })], { error: "Could not be read." }),
      never: { rows: [], cached: false, hint: "Its job has not run yet." },
      late: read([row("late", "l")], { fetchStatus: { state: "failed", at: hourAgo, reason: "offline" } as never }),
    }, ["module \"x\": two sources share an id"]));
    const source = (id: string) => wrong.sources.find((s) => s.id === id)!;
    assert.deepEqual(wrong.partial.map((p) => p.name), ["Inbound sources", "Support mail", "old", "never"], "what has no group is said above the list");
    assert.match(wrong.partial[1]!.reason, /The token was refused/);
    assert.match(wrong.partial[3]!.reason, /Its job has not run yet/);
    assert.equal(source("forms").note, "read in part");
    assert.match(source("forms").warning!.reason, /Only some could be read\. page 2: timed out/);
    assert.equal(source("mail").warning, null);
    assert.equal(source("old").warning, null, "a source with nothing but archived rows has no group to say it in");
    assert.equal(source("late").note, "out of date");
    assert.match(source("late").warning!.reason, /last fetch failed/i);
    assert.deepEqual(["mail", "forms", "old", "never", "late"].map((id) => source(id).incomplete), [true, true, true, true, true]);

    // The order and the filters of a source's own table.
    const table = {
      columns: [{ header: "Record" }, { header: "State" }],
      filters: [{ id: "", label: "All" }, { id: "mine", label: "Mine" }],
      items: {
        a: { group: "g", sort: "1", filters: ["", "mine"], cells: [[{ text: "a" }], [{ text: "waits" }]], detail: { title: "About a", facts: [{ label: "From", cells: [{ text: "Sam" }] }], note: "Said by the source." } },
        b: { group: "g", sort: "2", filters: [""], cells: [[], []] },
      },
    } as never;
    const tabled = feed({ gh: read([row("gh", "a", { url: "https://example.invalid/a", age_iso: hourAgo }), row("gh", "b", { url: "javascript:alert(1)" }), row("gh", "bad", { id: undefined })], { table }) });
    const listed = inboundPageOf(tabled);
    assert.deepEqual(listed.rows.map((r) => r.key), ["b", "a", "bad"], "the table's order, and a row outside it last");
    assert.deepEqual(listed.filters, { mine: "Mine" });
    assert.deepEqual(listed.rows.find((r) => r.key === "a")!.filters, ["mine"]);

    // One record.
    const record = inboundRecordOf(tabled, "gh:a")!;
    assert.deepEqual([record.url, record.activityAt, record.archivable], ["https://example.invalid/a", hourAgo, true]);
    assert.deepEqual(record.detail.facts!.map((f) => f.label), ["Record", "State", "From"], "the source's columns stand before its own facts");
    assert.equal(record.detail.note, "Said by the source.");
    assert.equal(inboundRecordOf(tabled, "gh:b")!.url, null, "an address that is no web address is not one");
    assert.equal(inboundRecordOf(tabled, "gh:bad")!.archivable, false, "a row without an identity can't be archived");
    assert.equal(inboundRecordOf(tabled, "gh:gone"), null);
    assert.equal(inboundRecordOf(tabled, "nobody:a"), null);
    assert.throws(() => inboundRecordOf(feed({ mail: read([], { error: "The token was refused." }) }), "mail:a"), /Support mail can't be read: The token was refused/);
    console.log("inbound page: all passed");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
