// @selftest react-server
// Self-test: what the Inbound page and its open record are read from (lib/pages/inbound.ts), over a made-up feed.
//   - a row holds its identity, its title in one line, and a project and a time only where the source gives them;
//   - a source that failed, was read in part or was never read is named with its reason above the list, whatever is drawn
//     there; one whose rows were all read but are old says why in its group;
//   - a record that no source sends is missing, and one whose source failed is unreadable, not missing;
//   - settings or a module's folder that can't be read are named, and a record is then unreadable, not gone; only "not there" is empty;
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
    const { inboundPageOf, inboundRecordOf, loadInboundPage, loadInboundRecord } = await import("../lib/pages/inbound");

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
    assert.deepEqual([c!.state, c!.decision], ["returned", "Decision requested"], "a request without words of its own has Review's");
    assert.deepEqual([a!.repository, c!.decision === a!.decision], [null, false]);
    assert.equal(d!.time, null);
    assert.equal(d!.title.length, 300);
    assert.equal(one.sources[0]!.note, "read 1h ago");
    assert.deepEqual([one.sources[0]!.warns, one.partial], [false, []]);

    // What may be missing is above the list, with rows or without. What was read and is only old is said in the group.
    const off = { job: "fetch-mail", enabled: false, managedBy: "jobs", lastSuccessAt: null, lastRunAt: null };
    const wrong = inboundPageOf(feed({
      mail: read([], { cached: false, fetchedAt: undefined, error: "The token was refused." }),
      forms: read([row("forms", "f")], { error: "Only some could be read.", detail: "page 2: timed out" }),
      old: read([row("old", "o", { archived: true })], { error: "Could not be read." }),
      never: { rows: [], cached: false, hint: "Its job has not run yet." },
      gone: { rows: [], cached: false, hint: "No cache at gone.json.", fetchStatus: { state: "ok", at: hourAgo } },
      late: read([row("late", "l")], { fetchStatus: { state: "failed", at: hourAgo, reason: "offline" } }),
      still: read([row("still", "s")], { producer: off }),
      shut: read([row("shut", "s", { archived: true })], { producer: off }),
    }, ["module \"x\": two sources share an id"]));
    const source = (id: string) => wrong.sources.find((s) => s.id === id)!;
    const said = (name: string) => wrong.partial.find((p) => p.name === name)?.reason ?? "";
    assert.deepEqual(wrong.partial.map((p) => p.name), ["Inbound sources", "Support mail", "forms", "old", "never", "gone", "late", "shut"]);
    assert.match(said("Support mail"), /The token was refused/);
    assert.match(said("forms"), /Only some could be read\. page 2: timed out/);
    assert.match(said("never"), /Its job has not run yet/);
    assert.match(said("gone"), /No cache at gone\.json/, "a status that says all is well does not hide that nothing was read");
    assert.match(said("late"), /last fetch failed/i);
    assert.deepEqual([source("forms").note, source("late").note], ["read in part", "out of date"]);
    assert.match(source("still").note!, /fetch-mail is switched off/, "rows that are only old say so in their group");
    assert.equal(source("still").warns, true);
    assert.match(said("shut"), /switched off/, "and above the list where there is no group");
    for (const id of ["mail", "never", "gone"]) assert.throws(() => inboundRecordOf(feed({ [id]: { rows: [], cached: false, hint: "Not read." } }), `${id}:x`), /can't be read: Not read/, "a record of a source that was never read is not gone");
    for (const rows of [[], [row("mail", "old")]]) assert.throws(() => inboundRecordOf(feed({ mail: { ...read(rows), fetchStatus: { state: "off", at: hourAgo, reason: "MAIL_KEY is not set" } } }), "mail:newer"), /The fetcher of Support mail is off, so what it sends now is not known\. MAIL_KEY is not set/, "nor one of a source that is not fetched now");

    // Its rows are there, and the last fetch failed: a record that isn't among them may be newer.
    const failing = feed({ late: read([row("late", "l")], { fetchStatus: { state: "failed", at: hourAgo, reason: "offline" } }) });
    assert.throws(() => inboundRecordOf(failing, "late:new"), /^Error: The last fetch of late failed, so what it sends now is not known\. offline$/);
    assert.equal(inboundRecordOf(failing, "late:l")!.key, "l");
    // Whatever stands after the source: with the settings damaged nobody knows, also of a key that no record may have.
    for (const id of ["gone:a", "gone:a\nb"]) assert.throws(() => inboundRecordOf(feed({}), id, undefined, () => "Not known."), /Not known/);
    assert.equal(inboundRecordOf(feed({}), "no-source-named", undefined, () => "Not known."), null);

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
    assert.equal(listed.sources[0]!.about, null);
    const untitled = (columns: unknown) => inboundPageOf(feed({ gh: read([row("gh", "a", { title: undefined }), row("gh", "b", { title: undefined })], { table: { ...(table as object), columns } as never }) })).rows;
    assert.deepEqual(untitled([{ header: "Record" }, { header: "State", fill: true }]).map((r) => r.title), ["b", "waits"], "a row with no title is called what the table's fill column says, else its key");
    assert.equal(untitled([{ header: "Record" }, { header: "State" }]).find((r) => r.key === "a")!.title, "a", "without a fill column, the first cell");
    const noted = feed({ gh: read([row("gh", "a")], { table: { ...(table as object), note: "At most 50 are read." } as never }) });
    assert.equal(inboundPageOf(noted).sources[0]!.about, "At most 50 are read.", "the table's note goes into the source's group");
    assert.deepEqual(listed.rows.find((r) => r.key === "a")!.filters, ["mine"]);
    assert.equal(inboundPageOf(feed({ gh: read([row("gh", "a")], { table: { ...(table as object), note: "x".repeat(900) } as never }) })).sources[0]!.about!.length, 900, "the note in full");
    // Two sources with one id for a filter, and one that is called as the list's own "All".
    const filtered = (id: string, label: string) => ({ columns: [{ header: "Record" }], filters: [{ id: "", label: "All" }, { id, label }], items: { a: { group: "", sort: "", filters: ["", id], cells: [[{ text: "a" }]] } } }) as never;
    const twice = inboundPageOf(feed({ gh: read([row("gh", "a")], { table: filtered("mine", "Mine") }), mail: read([row("mail", "a")], { table: filtered("mine", "To me") }), forms: read([row("forms", "a")], { table: filtered("mine", "Mine") }), shop: read([row("shop", "a")], { table: filtered("all", "All orders") }) }));
    assert.deepEqual(twice.filters, { mine: "Mine / To me", "all-of-source": "All orders" });
    assert.deepEqual(twice.rows.map((r) => r.filters), [["mine"], ["mine"], ["mine"], ["all-of-source"]]);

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

    // A record of a repository, with the columns of a source for one: it says the repository and the number first, and what it is.
    const cell = (text: string, kind?: "chip" | "age") => [kind ? { text, kind } : { text }];
    const item = (number: string, title: string, review: { text: string; kind: "chip" }[]) => ({
      group: "atlas", sort: "1", filters: [""], cells: [cell(number), cell(title), cell("mine", "chip"), [], review, cell("open"), cell(hourAgo, "age")],
      detail: { title, facts: [{ label: "State", cells: [{ text: "Open" }] }, { label: "Opened by", cells: [{ text: "mira" }] }] },
    });
    const repo = {
      columns: [{ header: "#" }, { header: "Title", fill: true }, { header: "Kind" }, { header: "CI" }, { header: "Review" }, { header: "State", hideWhenConstant: true }, { header: "Updated" }],
      filters: [{ id: "", label: "All" }],
      items: { "acme/atlas#13": item("#13", "Title of acme/atlas#13", [{ text: "draft", kind: "chip" }]), "acme/atlas#14": item("#14", "Another", []) },
    } as never;
    const gh = feed({ gh: read([row("gh", "acme/atlas#13", { type: "pr-mine", age_iso: hourAgo }), row("gh", "acme/atlas#14", { title: "Its own words", type: "item", url: "https://example.invalid/acme/atlas/issues/14" })], { table: repo }) });
    assert.equal(inboundPageOf(gh).rows[0]!.repository, "atlas", "a row has little room");
    const twins = inboundPageOf(feed({ gh: read([row("gh", "acme/site#1"), row("gh", "beta/site#2"), row("gh", "beta/shop#3")]) })).rows;
    assert.deepEqual(twins.map((r) => r.repository), ["acme/site", "beta/site", "shop"], "two of one name keep their owners");
    const facts = (id: string) => inboundRecordOf(gh, id)!.detail.facts!.map((f) => `${f.label}: ${f.cells.map((c) => c.text).join(", ")}`);
    assert.deepEqual(facts("gh:acme/atlas#13"), ["Repository: acme/atlas", "Number: #13", "Kind: Your pull request", "Review: Draft", `Updated: ${hourAgo}`, "State: Open", "Opened by: mira"],
      "no second title, no bare #, and no column that the table hides; a chip starts like a sentence, and what is yours says so");
    assert.deepEqual(facts("gh:acme/atlas#14").slice(0, 4), ["Repository: acme/atlas", "Number: #14", "Kind: Issue", "Title: Another"], "a title that says something else stays");

    // One record alone: the table shows its State column then, as a word. A Kind that is the source's own stays in place of Review's.
    const alone = feed({ gh: read([row("gh", "acme/atlas#13", { url: "https://example.invalid/acme/atlas/pull/13" })], { table: { ...(repo as object), items: { "acme/atlas#13": { group: "atlas", sort: "1", filters: [""], cells: [[], [], cell("release"), [], [], cell("open"), []] } } } as never }) });
    assert.deepEqual(inboundRecordOf(alone, "gh:acme/atlas#13")!.detail.facts!.map((f) => `${f.label}: ${f.cells[0]!.text}`), ["Repository: acme/atlas", "Number: #13", "Kind: release", "State: Open"]);

    // The task made from a record, and why there may be one that is not seen.
    assert.deepEqual([record.task, record.tasksUnread], [null, null]);
    const task = { id: "T-0007", key: "ATLAS-3", title: "Answer the shop", status: "doing", href: "/tasks?task=T-0007" };
    const made = { ...feed({ mail: read([row("mail", "a", { task }), row("mail", "b")]) }), tasksUnread: "A task file can't be read." };
    assert.deepEqual(inboundRecordOf(made, "mail:a", (status) => (status === "doing" ? "In progress" : status))!.task, { ...task, status: "In progress" }, "the status in the word of the settings");
    assert.deepEqual([inboundRecordOf(made, "mail:b")!.task, inboundRecordOf(made, "mail:b")!.tasksUnread], [null, "A task file can't be read."]);

    // A cache file of another shape is not a source with nothing in it.
    const { buildInboundFeed } = await import("../lib/data/inbound");
    const put = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), text);
    };
    put("dodd.config.yaml", "moduleRoots: [mods]\n");
    put("mods/feed/dodd.module.yaml", "name: feed\ncontributes:\n  inbound:\n    - { id: odd, label: Odd feed, reader: rows-file, renderer: github, cache: odd.json }\n");
    put(".dodd/cache/odd.json", JSON.stringify({ fetchedAt: hourAgo, items: [{ key: "a" }] }));
    const odd = inboundPageOf(await buildInboundFeed());
    assert.deepEqual([odd.rows, odd.partial.map((p) => p.name), odd.sources[0]!.note], [[], ["Odd feed"], "could not read"]);
    assert.match(odd.partial[0]!.reason, /holds no list of rows/);

    // Without a provider nobody has checked the rows: none is lost for want of a key, and a number is a text.
    put(".dodd/cache/odd.json", JSON.stringify({ fetchedAt: hourAgo, rows: [{ title: "One" }, { title: 7 }, {}, { key: 12, title: "Twelve" }, { key: "" }] }));
    put(".dodd/cache/odd.status.json", JSON.stringify({ state: "failed", at: hourAgo, reason: { code: 3 } }));
    const loose = await buildInboundFeed(), rows = inboundPageOf(loose).rows;
    assert.deepEqual(rows.map((r) => r.title), ["One", "7", "Record without a key 3", "Twelve", "Record without a key 5"]);
    assert.equal(new Set(rows.map((r) => r.id)).size, 5);
    assert.deepEqual(rows.map((r) => inboundRecordOf(loose, r.id)!.archivable), [false, false, false, true, false], "what has no key has no identity to archive");
    assert.match(inboundPageOf(loose).partial[0]!.reason, /^The last fetch failed .+ ago\. Showing data from .+ ago\.$/, "a reason that is no text is none");
    fs.rmSync(path.join(root, ".dodd/cache/odd.status.json"));
    put(".dodd/cache/odd.json", JSON.stringify({ fetchedAt: hourAgo, items: [{ key: "a" }] }));

    // The settings and the modules' folders: "No sources are connected yet" stands only where there are none.
    const { recheckContributions } = await import("../lib/data/contributions");
    const both = async (id = "odd:a") => {
      recheckContributions();
      const page = await loadInboundPage(), record = await loadInboundRecord(id);
      return { sources: page.sources.length, named: page.partial.map((p) => p.name), why: page.partial[0]?.reason ?? "", missing: Boolean(record.missing), error: record.error?.reason ?? "" };
    };
    const manifest = path.join(root, "mods/feed/dodd.module.yaml"), text = fs.readFileSync(manifest, "utf8");
    const well = await both();
    assert.deepEqual([well.sources, well.named, well.missing], [1, ["Odd feed"], false]);

    put("dodd.config.yaml", "moduleRoots: [mods\n");
    const torn = await both();
    assert.deepEqual([torn.sources, torn.named, torn.missing], [0, ["Inbound sources"], false], "damaged settings");
    for (const said of [torn.why, torn.error]) assert.match(said, /^dodd\.config\.yaml can't be used, so the sources of the packs aren't known\. Correct the file, then retry\.$/);
    assert.equal((await both("no-source-named")).missing, true, "an address that names no source is of no record");
    put("dodd.config.yaml", "moduleRoots: [mods]\n");

    // A pack whose job, page and service are refused: its module is loaded with its sources, so nothing hides a record.
    // @ts-expect-error -- the fixture is plain JavaScript, shared with the browser tests
    const { installContractPack } = await import("../../../packages/core-lib/src/fixtures/contract-pack-fixture.mjs");
    const pack = installContractPack("dodd-inbound-pack-");
    fs.cpSync(pack.packDir, path.join(root, "packs/fx-notes-pack"), { recursive: true });
    pack.cleanup();
    put("dodd.config.yaml", "moduleRoots: [mods, packs/fx-notes-pack/modules]\n");
    recheckContributions();
    const { contributions } = await import("../lib/data/contributions");
    assert.match(contributions().problems.overview.join("\n"), /job 'notes-stray' is not a job contribution/);
    const refused = await both("nobody:x");
    assert.deepEqual([contributions().sourcesUnread, refused.missing, refused.named], [false, true, ["Odd feed"]], "a refused job hides no source, so Inbound names none");
    // The same pack switched off: whether the record is gone isn't known.
    put(".dodd/machine.yaml", "version: 1\npackOverrides:\n  fx-notes-pack: { enabled: false }\n");
    assert.match((await both("nobody:x")).error, /may be of a pack that doesn't run: fx-notes-pack\./);
    fs.rmSync(path.join(root, ".dodd/machine.yaml"));
    // A folder whose own name reads like a refused job: its module doesn't load at all.
    put("mods/old job 'mail'/dodd.module.yaml", "name: [");
    assert.equal((await both("nobody:x")).missing, false);
    fs.rmSync(path.join(root, "mods/old job 'mail'"), { recursive: true });
    put("dodd.config.yaml", "moduleRoots: [mods]\n");

    put("mods/feed/dodd.module.yaml", "name: [");
    const damaged = await both();
    assert.deepEqual([damaged.sources, damaged.named, damaged.missing], [0, ["Inbound sources"], false], "a damaged module");
    assert.match(damaged.error, /doesn't load, so the source of this record may be missing/);

    // A file that may not be read, or that another program holds: its reason names the module's file, not where on this computer it is.
    put("mods/feed/dodd.module.yaml", text);
    const real = fs.readFileSync;
    fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: []) => {
      if (path.resolve(String(file)) === path.resolve(manifest)) throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${path.resolve(manifest)}'`), { code: "EBUSY" });
      return real(file, ...rest);
    }) as typeof fs.readFileSync;
    try {
      await both();
      const { inbound, overview } = contributions().problems, said = [...inbound, ...overview].join("\n");
      assert.match(said, /EBUSY: resource busy or locked, open 'the pack mods[\\/]feed[\\/]dodd\.module\.yaml'/);
      assert.ok(!said.includes(path.basename(root)), said);
    } finally {
      fs.readFileSync = real;
    }

    // The same for a provider that can't be loaded, and for one that fails while it reads, also where no quotes stand around the path.
    const provider = (code: string) => put("mods/late/provider.cjs", code), config = "globalThis.lateFile";
    Object.assign(globalThis, { lateFile: path.join(root, "mods/late/data.json") });
    put("mods/late/package.json", "{}");
    put("mods/late/dodd.module.yaml", "name: late\ndashboardProvider: { version: 1, entry: provider.cjs }\ncontributes:\n  inbound:\n    - { id: late, label: Late, reader: provider, renderer: github }\n");
    provider(`throw new Error("Invalid config " + ${config} + ".");`);
    await both();
    for (const list of [contributions().problems.inbound, contributions().problems.overview]) {
      const said = list.find((p) => p.startsWith("late: dashboard provider could not load")) ?? "";
      assert.match(said, /Invalid config the pack mods[\\/]late[\\/]data\.json\.$/);
    }
    provider(`const fail = () => { throw new Error("Can't use " + ${config}); };\nexports.version = 1;\nexports.createDashboardProvider = () => ({ readSource: async () => fail(), cachedSource: fail });\n`);
    recheckContributions();
    const { inboundCachedDecisions } = await import("../lib/data/inbound");
    assert.match((await buildInboundFeed()).sources.late!.error!, /^Can't use the pack mods[\\/]late[\\/]data\.json$/);
    assert.ok(!JSON.stringify(inboundCachedDecisions()).includes(path.basename(root)), "nor from what is kept");
    // A provider may also return its failure, with its details, and the file of a fetcher may say why it failed: the same, in full otherwise.
    const place = path.join(root, "mods/late/data.json"), seen = "the pack mods[\\\\/]+late[\\\\/]+data\\.json";
    const other = process.platform === "win32" ? place.toUpperCase().replace("DATA.JSON", "data.json").replace("LATE", "late") : place;
    const told = { rows: [], cached: false, error: `No ${place}`, detail: `line 1\n${JSON.stringify({ at: place })}\n${other}`, hint: `Write ${place}` };
    put("mods/late/returns.cjs", `exports.version = 1;\nexports.createDashboardProvider = () => { const told = ${JSON.stringify(told)}; return { readSource: async () => told, cachedSource: () => told }; };\n`);
    put("mods/late/dodd.module.yaml", fs.readFileSync(path.join(root, "mods/late/dodd.module.yaml"), "utf8").replace("provider.cjs", "returns.cjs").replace("renderer: github", "renderer: github, cache: late.json"));
    put(".dodd/cache/late.status.json", JSON.stringify({ state: "failed", at: hourAgo, reason: `No ${place}` }));
    recheckContributions();
    const late = (await buildInboundFeed()).sources.late!;
    for (const said of [late.error, late.hint, late.fetchStatus?.reason]) assert.match(said ?? "", new RegExp(`^(No|Write) ${seen}$`));
    assert.match(late.detail ?? "", new RegExp(`^line 1\n\\{"at":"${seen}"\\}\n${seen}$`));
    assert.match(inboundCachedDecisions().unchecked.join("\n"), new RegExp(`Late: No ${seen}`));
    // What it says or throws can be no text: that source is named, and the page stays.
    put("mods/late/dodd.module.yaml", fs.readFileSync(path.join(root, "mods/late/dodd.module.yaml"), "utf8").replace("returns.cjs", "odd.cjs"));
    const NO_WORDS = "It failed without saying why.";
    for (const [n, [code, words]] of ([
      ["return { rows: [], cached: false, error: { code: 7 }, hint: 3 }", NO_WORDS], ["return { rows: [], cached: false, error: new Error('Refused.') }", "Refused."],
      ["return { rows: [], cached: false, error: 42 }", NO_WORDS], ["return { rows: [], cached: true, error: null, hint: {} }", undefined],
      ["throw 'Signed out.'", "Signed out."], ["throw undefined", NO_WORDS],
    ] as [string, string | undefined][]).entries()) {
      put("mods/late/dodd.module.yaml", fs.readFileSync(path.join(root, "mods/late/dodd.module.yaml"), "utf8").replace(/odd\d*\.cjs/, `odd${n}.cjs`));
      put(`mods/late/odd${n}.cjs`, `exports.version = 1;\nconst say = () => { ${code}; };\nexports.createDashboardProvider = () => ({ readSource: async () => say(), cachedSource: say });\n`);
      fs.rmSync(path.join(root, ".dodd/cache/late.status.json"), { force: true });
      recheckContributions();
      assert.equal((await buildInboundFeed()).sources.late!.error, words, code);
      const page = await loadInboundPage();
      assert.deepEqual([page.error, page.partial.some((p) => p.name === "Late" && p.reason.includes(words ?? "?"))], [undefined, Boolean(words)], code);
      inboundCachedDecisions();
    }
    put("mods/late/odd9.cjs", "throw null;\n");
    put("mods/late/dodd.module.yaml", fs.readFileSync(path.join(root, "mods/late/dodd.module.yaml"), "utf8").replace(/odd\d*\.cjs/, "odd9.cjs"));
    recheckContributions();
    assert.match(contributions().problems.inbound.join("\n"), /late: dashboard provider could not load: It failed without saying why\./);
    fs.rmSync(path.join(root, "mods/late"), { recursive: true });

    // The settings may be a link into a folder that may not be opened: that is not "no settings". And a right that comes back while a slow
    // source answers: what was shut when the page began to read is named.
    const stat = fs.statSync, settings = path.join(root, "dodd.config.yaml");
    let shut = true, opens = "";
    fs.statSync = ((file: fs.PathLike, ...rest: []) => {
      if (opens && String(file).endsWith(opens)) shut = false;
      if (shut && path.resolve(String(file)) === settings) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      return stat(file, ...rest);
    }) as typeof fs.statSync;
    try {
      const linked = await both("nobody:x");
      assert.match(linked.why, /^dodd\.config\.yaml can't be used/);
      assert.match(linked.error, /^dodd\.config\.yaml can't be used/);
      shut = false;
      recheckContributions();
      assert.equal(contributions().inbound.length, 1);
      [shut, opens] = [true, "odd.json"];
      const page = await loadInboundPage();
      assert.deepEqual([shut, page.partial[0]?.name], [false, "Inbound sources"]);
    } finally {
      fs.statSync = stat;
    }

    // A folder that may not be opened: its file isn't found, and asking for it is refused. Windows has no chmod, so the refusal is made up.
    fs.rmSync(manifest);
    const none = await both();
    assert.deepEqual([none.sources, none.named, none.missing, none.error], [0, [], true, ""], "not there is empty, and its record is gone");
    const access = fs.accessSync;
    fs.accessSync = (file, mode) => {
      if (path.resolve(String(file)) === path.resolve(manifest)) throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      access(file, mode);
    };
    try {
      const shut = await both();
      assert.deepEqual([shut.sources, shut.named, shut.missing], [0, ["Inbound sources"], false], "a closed folder");
      for (const said of [shut.why, shut.error]) assert.match(said, /^The folder or file of a pack or module isn't there or can't be read, so its sources may be missing\./);
    } finally {
      fs.accessSync = access;
    }
    put("mods/feed/dodd.module.yaml", text);
    assert.deepEqual(await both(), well, "readable again: as before");
    console.log("inbound page: all passed");
  } finally {
    // Reading the feed may leave a watcher on the workspace, and Windows does not remove a watched folder: that is no failure.
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      console.warn(`left behind: ${root}`);
    }
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
