// @selftest react-server, slow
// What the Context tab of a project reads (lib/data/project-context.ts, app/projects/[key]/tabs/context/load.ts), on a made-up workspace:
// the sources, the search, one source in full, the updates to them, never those of another project, and each source of that missing, damaged
// and not allowed: only "missing" may look empty. Every answer is a read in a child process; "not allowed" is ops/scripts/lib/fault-preload.mjs.
// What is drawn of it: e2e/specs/39-project-context.spec.mjs.
//
//   node --conditions=react-server --import tsx scripts/project-context-tab.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileOf, writeContext } from "../e2e/fixtures/project-context.mjs";
import { writeProjects } from "../e2e/fixtures/projects.mjs";

/** The child's part: `[key, address, source]`. */
const ASKED = process.env.CONTEXT_TAB_ASK;
const workspace = ASKED ? process.env.DODD_HOME! : fs.mkdtempSync(path.join(tmpdir(), "dodd-context-tab-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_WORKSPACE", "DODD_STAGING", "DODD_GH_ACCOUNTS"]) delete process.env[key];
const at = (rel: string) => path.join(workspace, rel);
// Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });

async function read(key: string, address: string, source: string) {
  const { loadContext, loadSource } = await import("../app/projects/[key]/tabs/context/load");
  const { loadProjectFigures } = await import("../lib/pages/project");
  const view = await loadContext(key, address);
  return { onMe: (await loadProjectFigures(key)).figures?.waiting.now ?? null, view: { ...view, updates: null }, updates: view.error ? null : await view.updates, source: source ? await loadSource(key)(source) : null };
}
type Answer = Awaited<ReturnType<typeof read>>;

let passed = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.log(`  FAIL  ${name}\n${(error as Error).message.split("\n").slice(0, 12).join("\n")}`);
  }
};

async function main() {
  writeProjects(workspace);
  await writeContext(workspace);
  const preload = new URL("../../../ops/scripts/lib/fault-preload.mjs", pathToFileURL(process.argv[1]!)).href;
  const ask = (what: { key?: string; address?: string; source?: string } = {}, shut: { op: string; match: string }[] = []): Answer => {
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, process.argv[1]!], {
      encoding: "utf8", windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, CONTEXT_TAB_ASK: JSON.stringify([what.key ?? "ATLAS", what.address ?? "", what.source ?? ""]), DODD_FAULTS: JSON.stringify(shut.map((f) => ({ code: "EACCES", times: 10_000, op: f.op, match: at(f.match) }))) },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout.trim().split("\n").at(-1)!) as Answer;
  };
  /** `rel` as `text` says while `fn` runs; null takes it away. */
  const changed = (rel: string, text: string | Buffer | null, fn: () => void) => {
    const kept = `${workspace}-kept`, was = fs.existsSync(at(rel));
    if (was) fs.renameSync(at(rel), kept);
    try {
      if (text !== null) fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
      if (text !== null) fs.writeFileSync(at(rel), text);
      fn();
    } finally {
      fs.rmSync(at(rel), { recursive: true, force: true });
      if (was) fs.renameSync(kept, at(rel));
    }
  };
  const RETRY = "retry-policy", retryFile = `content/${fileOf(RETRY)}`;

  const whole = ask({ source: RETRY });
  check("its sources, newest first, whose they are, the main one, and what the project is", () => {
    const { view } = whole;
    assert.equal(view.error, undefined);
    assert.deepEqual(view.partial, []);
    assert.equal(view.purpose, "Payouts, refunds and bank connectors");
    assert.equal(view.total, 12);
    assert.deepEqual(view.sources.filter((s) => s.shared).map((s) => s.title), ["Retry policy for payouts", "Idempotency key standard", "SEPA settlement cutoffs", "Incident review 12 Dec"]);
    assert.equal(view.sources.filter((s) => !s.shared)[0]!.title, "Bank B timeout notes");
    assert.deepEqual(view.sources.filter((s) => s.main).map((s) => s.id), ["bank-b-timeouts"]);
    assert.ok(view.sources.every((s) => s.trouble === null && s.at));
    assert.deepEqual(view.related, [{ key: "ORBIT", name: "Webhook delivery", why: "Sends the payout webhooks" }, { key: "NOVA", name: "Invoice tax engine", why: "Adds tax lines to payouts" }]);
    assert.equal(view.found, null, "nothing is searched");
  });

  check("the updates: what waits, what was decided, each on its way to Review", () => {
    const { updates } = whole;
    assert.deepEqual(updates!.partial, []);
    assert.deepEqual(updates!.waiting.map((u) => u.title), ["Name the bank before a replay"]);
    assert.match(updates!.waiting[0]!.id, /^update:ATLAS\//);
    assert.equal(updates!.total, 2);
    assert.deepEqual(updates!.decided.map((u) => u.outcome), ["applied", "applied"]);
  });

  check("an update that can't be applied any more stays in the list and leaves the number, here as under \"Waiting on me\"", () => {
    const waits = ({ updates, onMe }: Answer) => [updates!.waiting.length, updates!.waiting.filter((u) => u.counts).length, onMe!];
    // The header counts the project's questions as well.
    const [, , before] = waits(whole);
    assert.deepEqual(waits(whole), [1, 1, before]);
    changed(`content/${fileOf("dead-letters")}`, null, () => {
      const gone = ask();
      assert.deepEqual(waits(gone), [1, 0, before! - 1]);
      assert.equal(gone.updates!.waiting[0]!.state.word, "A file isn't available");
    });
    changed(`content/${fileOf("dead-letters")}`, "# Written anew since\n", () => assert.deepEqual(waits(ask()), [1, 0, before! - 1]));
  });

  check("one source in full: its text, what its header says, where it is from", () => {
    const { source } = whole;
    assert.equal(source!.title, "Retry policy for payouts");
    assert.equal(source!.path, retryFile);
    assert.equal(source!.library, `/library?item=${encodeURIComponent(fileOf(RETRY))}`);
    assert.deepEqual(source!.fields, [{ name: "type", value: "note" }, { name: "status", value: "agreed" }]);
    assert.match(String(source!.html), /<h2[^>]*>Backoff/);
    assert.doesNotMatch(String(source!.html), /status: agreed/, "the header is not in the text");
    assert.match(source!.text, /^---\ntype: note/, "Raw is the file as it is");
    assert.equal(source!.origin, "Listed in project-context.yaml");
    assert.match(source!.digest!, /^[0-9a-f]{64}$/);
    assert.deepEqual(source!.waiting, []);
    assert.deepEqual(ask({ source: "dead-letters" }).source!.waiting.map((u) => u.title), ["Name the bank before a replay"]);
  });

  check("a long source is whole, past the parts it is read in", () => {
    const long = `# Long\n\n${Array.from({ length: 4000 }, (_, i) => `Line ${i} of it.`).join("\r\n")}\r\n`;
    changed(retryFile, long, () => assert.equal(ask({ source: RETRY }).source!.text, long));
  });

  check("the search: in texts and titles, by whole words, and that nothing was found", () => {
    const found = ask({ address: "tab=context&q=retry" }).view.found!;
    assert.deepEqual(new Set(found.rows.map((r) => r.id)), new Set(["retry-policy", "incident-review", "bank-b-timeouts"]));
    assert.equal(found.total, 3);
    assert.match(found.rows.find((r) => r.id === "bank-b-timeouts")!.words, /longer wait before a retry/);
    assert.match(found.rows.find((r) => r.id === "retry-policy")!.words, /^When to retry Retry transient 5xx responses/, "neither the file's header nor its title");
    assert.equal(ask({ address: "q=retr" }).view.found!.total, 3);
    assert.deepEqual(ask({ address: "q=retr&word=1" }).view.found, { rows: [], total: 0 });
    assert.equal(ask({ address: "q=%20%20" }).view.found, null, "blanks search nothing");
    // A list above a line, far from the start: no header, and the match stands in it.
    changed(retryFile, `# Long\n\n${"Nothing here.\n".repeat(400)}\nAnimals:\n- a zebra\n---\nAfter the line.\n`, () => assert.match(ask({ address: "q=zebra" }).view.found!.rows[0]!.words, /zebra/));
  });

  check("more related projects than are listed are said", () => {
    const relationships = Array.from({ length: 60 }, (_, i) => ({ from: "ATLAS", to: "NOVA", type: "related_to", note: `Reason ${i}` }));
    changed("project-context.yaml", JSON.stringify({ version: 1, relationships }), () => {
      const { view } = ask();
      assert.deepEqual([view.error, view.related.length, view.moreRelated], [undefined, 50, 10]);
    });
  });

  check("nothing of another project: neither its sources nor its updates", () => {
    const orbit = ask({ key: "ORBIT", source: "bank-b-timeouts" });
    assert.deepEqual(orbit.view.sources, []);
    assert.deepEqual([orbit.updates!.waiting, orbit.updates!.total], [[], 0]);
    assert.equal(orbit.source!.missing, true);
    assert.deepEqual(ask({ key: "NOVA" }).view.sources.map((s) => s.id).sort(), ["idempotency", "incident-review", "retry-policy", "sepa-cutoffs"]);
  });

  check("project-context.yaml: without it only what stands in the project's own folder; damaged and not allowed say so", () => {
    changed("project-context.yaml", null, () => {
      const { view } = ask();
      assert.deepEqual([view.error, view.partial, view.related, view.sources.filter((s) => s.shared)], [undefined, [], [], []]);
      const own = view.sources.find((s) => s.title === "Bank B timeout notes")!;
      assert.equal(ask({ source: own.id }).source!.origin, "In a folder of the project");
      assert.deepEqual(ask({ key: "NOVA" }).view.sources, [], "a project without a document has none");
    });
    changed("project-context.yaml", "version: [", () => assert.match(ask().view.error!.reason, /project-context\.yaml can't be opened, is damaged/));
    assert.ok(ask({}, [{ op: "openSync", match: "project-context.yaml" }]).view.error);
  });

  check("another file that is damaged or shut is named, not project-context.yaml", () => {
    const why = (a: Answer) => a.view.error?.reason ?? "";
    for (const [rel, names] of [
      ["content/projects/nova/project.yaml", /content\/projects\/nova\/project\.yaml is invalid/], [".dodd/machine.yaml", /^\.dodd\/machine\.yaml can't be opened/],
      ["content/tasks/settings.yaml", /^content\/tasks\/settings\.yaml can't be opened/], ["dodd.config.yaml", /^dodd\.config\.yaml can't be opened/],
    ] as const) changed(rel, "version: [", () => {
      const broken = ask({ source: RETRY });
      assert.match(why(broken), names);
      assert.doesNotMatch(why(broken), /project-context\.yaml/);
    });
    changed("content/tasks/settings.yaml", "statuses: []\n", () => {
      const settings = "content/tasks/settings.yaml";
      assert.match(why(ask({}, [{ op: "openSync", match: settings }, { op: "readFileSync", match: settings }])), /^content\/tasks\/settings\.yaml can't be opened/);
    });
  });

  check("a source that is gone, shut, too large or no text says it on its row, in the search and when it is open", () => {
    const row = (a: Answer) => a.view.sources.find((s) => s.id === RETRY)!.trouble;
    const search = { address: "q=bank", source: RETRY };
    changed(retryFile, null, () => {
      const gone = ask(search);
      assert.equal(row(gone), "File missing");
      assert.deepEqual(gone.view.partial.map((p) => p.name), ["Retry policy for payouts"]);
      assert.match(gone.source!.why!, /not there any more/);
      assert.equal(gone.source!.html, null, "never an empty document");
    });
    const shut = ask(search, [{ op: "openSync", match: retryFile }, { op: "readFileSync", match: retryFile }]);
    assert.deepEqual([shut.view.partial.map((p) => p.name), row(shut)], [["Retry policy for payouts"], "Can't be opened"]);
    assert.match(shut.source!.why!, /can't be opened/);
    changed(retryFile, Buffer.from([0x43, 0x61, 0x66, 0xe9, 0x0a]), () => assert.match(ask({ source: RETRY }).source!.why!, /not UTF-8/));
    changed(retryFile, "a".repeat(1024 * 1024 + 1), () => assert.match(ask({ source: RETRY }).source!.why!, /over 1 MB/));
  });

  check("a header that is no YAML leaves the text, and Raw shows it", () => {
    changed(retryFile, "---\ntype: [\n---\n\n# Still here\n", () => {
      const { source } = ask({ source: RETRY });
      assert.deepEqual(source!.fields, []);
      assert.match(String(source!.html), /Still here/);
    });
  });

  check("a document named in the text opens in the Library, and a name that leads nowhere is no link", () => {
    const named = "vault/learnings/held-payouts/README.md";
    changed(`content/${named}`, "# Held payouts\n", () => changed(retryFile, "# Retry policy\n\nSee [[held-payouts]] and [[Nobody wrote this]].\n", () => {
      const html = String(ask({ source: RETRY }).source!.html);
      assert.ok(html.includes(`href="/library?item=${encodeURIComponent(named)}"`), html);
      assert.match(html, /and Nobody wrote this \(no document has this name\)/);
    }));
  });

  check("the updates: a damaged and a shut store are said, and no number is a plain one then", () => {
    const store = ".dodd/knowledge-updates";
    const one = fs.readdirSync(at(store)).find((f) => f.endsWith(".receipt.json"))!;
    changed(`${store}/${one}`, "{", () => {
      const { updates } = ask();
      assert.ok(updates!.partial.length || updates!.error, "it is said");
    });
    changed(store, null, () => {
      const { updates } = ask();
      assert.deepEqual([updates!.error, updates!.partial, updates!.waiting], [undefined, [], []]);
    });
    const { updates } = ask({}, [{ op: "readdirSync", match: store }]);
    assert.ok(updates!.partial.length || updates!.error, "a shut store is no empty one");
  });

  check("no answer holds a path of this PC", () => {
    const all = JSON.stringify([whole, ask({}, [{ op: "openSync", match: "project-context.yaml" }])]);
    assert.ok(!all.includes(JSON.stringify(workspace).slice(1, -1)));
  });

  fs.rmSync(workspace, { recursive: true, force: true });
  console.log(`context tab: ${passed} checks passed`);
}

if (ASKED) void read(...(JSON.parse(ASKED) as [string, string, string])).then((answer) => { process.stdout.write(JSON.stringify(answer), () => process.exit(0)); }); // an exit cuts a long answer off where a pipe is written later, as on Linux
else void main();
