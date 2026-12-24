// listAllUpdates(): every registered project's proposals in one read-only pass.
//
// listUpdates builds a snapshot for each project and one or two more for each record (all with the
// whole frontmatter discovery when this was written: listing many projects took 19-24 s on a real
// workspace of 14 projects and 21 records). listAllUpdates builds one snapshot.
// These checks pin:
//   - the same status listUpdates gives, for every state the engine can produce;
//   - the cost, as snapshot counts through the `onSnapshot` seam, not timing alone: one
//     snapshot and no frontmatter discovery when the registry places every record, and a
//     discovered snapshot built at most once when it cannot;
//   - a record on a frontmatter-discovered source still listed correctly;
//   - one update by itself (getUpdate, and the list with `only`): the same counts;
//   - that a discovery which looks for the updates' files alone says what the whole one says, also
//     beyond its limits, where Apply can't reach a file;
//   - that nothing is written, locked or recovered, and that limits and the empty case hold;
//   - a time bound on many records.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { stringify } from "yaml";
import { createProjectContextService, ProjectContextError, type ProjectUpdateSummary, type UpdateSummary } from "./index.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-list-all-"));
let count = 0;
const test = (name: string, run: () => void) => { run(); console.log(`OK ${++count}: ${name}`); };
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const read = (file: string) => fs.readFileSync(file, "utf8");
const outcome = (run: () => unknown) => { try { return run(); } catch (e) { assert.ok(e instanceof ProjectContextError, String(e)); return [e.code, e.message]; } };

function make(name: string, discover = false) {
  const root = path.join(tmp, name); fs.mkdirSync(root, { recursive: true });
  const put = (rel: string, text: string) => { const file = path.join(root, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n  - {key: CC, name: Cairn}\n");
  const registry = { version: 1, sources: [] as { id: string; path: string; owner: string }[], projects: {} as Record<string, { aliases: string[] }>, discover: { frontmatter: discover } };
  const save = () => put("project-context.yaml", stringify(registry));
  save();
  const addSource = (project: string, label: string) => {
    const rel = `projects/${project.toLowerCase()}/${label}.md`, id = `${project.toLowerCase()}-${label}`;
    const file = put(`content/${rel}`, "# Notes\nOriginal.\n");
    registry.sources.push({ id, path: rel, owner: project }); save();
    return { id, file, rel };
  };
  const service = (onSnapshot?: (discover: boolean) => void, onDiscover?: (only?: string[]) => void) => createProjectContextService({ workspaceRoot: root, onSnapshot, onDiscover });
  const stateDir = path.join(root, ".dodd", "knowledge-updates");
  const receipt = (id: string, body: unknown) => put(`.dodd/knowledge-updates/${id}.receipt.json`, JSON.stringify(body));
  return { root, put, registry, save, addSource, service, stateDir, receipt };
}
type Fixture = ReturnType<typeof make>;

const LINE = "- Added line.\n";
function single(x: Fixture, project: string, label: string) {
  const s = x.addSource(project, label);
  const p = x.service().proposeUpdate({ project, sourceId: s.id, expectedDigest: hash(read(s.file)), text: read(s.file) + LINE, reason: `single ${label}` });
  return { s, p };
}
function related(x: Fixture, project: string, label: string) {
  const files = [x.addSource(project, `${label}-a`), x.addSource(project, `${label}-b`)];
  const p = x.service().proposeRelatedUpdate({ project, reason: `related ${label}`, files: files.map((f) => ({ sourceId: f.id, expectedDigest: hash(read(f.file)), text: read(f.file) + LINE })) });
  return { files, p };
}

/** One proposal in every state the engine can produce. */
function everyState(x: Fixture) {
  const svc = x.service();
  const want: Record<string, { project: string; id: string; status: UpdateSummary["status"] }> = {};
  const note = (key: string, project: string, id: string, status: UpdateSummary["status"]) => { want[key] = { project, id, status }; };

  note("single pending", "AA", single(x, "AA", "s-pending").p.id, "proposed");
  { const { s, p } = single(x, "AA", "s-blocked"); fs.appendFileSync(s.file, "- an edit made elsewhere\n"); note("single blocked", "AA", p.id, "conflict"); }
  { const { p } = single(x, "AA", "s-applied"); svc.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }); note("single applied", "AA", p.id, "applied"); }
  { const { s, p } = single(x, "AA", "s-drifted"); svc.applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true }); fs.appendFileSync(s.file, "- drift\n"); note("single applied, then edited", "AA", p.id, "applied"); }
  { const { p } = single(x, "AA", "s-interrupted"); x.receipt(p.id, { status: "intent", nextDigest: p.nextDigest }); note("single interrupted", "AA", p.id, "interrupted"); }

  note("set pending", "BB", related(x, "BB", "r-pending").p.id, "proposed");
  { const { files, p } = related(x, "BB", "r-blocked"); fs.appendFileSync(files[1].file, "- an edit made elsewhere\n"); note("set blocked", "BB", p.id, "conflict"); }
  { const { p } = related(x, "BB", "r-applied"); svc.applyRelatedUpdate({ project: "BB", proposalId: p.id, reviewedDigest: p.revisionSetDigest, confirmed: true }); note("set applied", "BB", p.id, "applied"); }
  { const { files, p } = related(x, "BB", "r-drifted"); svc.applyRelatedUpdate({ project: "BB", proposalId: p.id, reviewedDigest: p.revisionSetDigest, confirmed: true }); fs.writeFileSync(files[0].file, "# Notes\nOriginal.\n"); note("set changed since applied", "BB", p.id, "conflict"); }
  const interrupt = (label: string) => {
    const { files, p } = related(x, "BB", label);
    x.receipt(p.id, { status: "intent", revisionSetDigest: p.revisionSetDigest, files: p.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });
    return { files, p };
  };
  { const { p } = interrupt("r-interrupted"); note("set interrupted", "BB", p.id, "interrupted"); }
  { const { files, p } = interrupt("r-reconciled"); for (const f of files) fs.appendFileSync(f.file, LINE); const r = svc.reconcileUpdate({ project: "BB", proposalId: p.id }); assert.equal(r.status, "reconciled"); note("set reconciled", "BB", p.id, "applied"); }
  { const { s, p } = single(x, "CC", "s-gone"); x.registry.sources = x.registry.sources.filter((item) => item.id !== s.id); x.save(); note("source removed", "CC", p.id, "unavailable"); }
  { const { p } = single(x, "AA", "s-declined"); svc.declineUpdate({ project: "AA", proposalId: p.id, expected: p.nextDigest, reason: "Not now.", decidedBy: "me" }); note("single declined", "AA", p.id, "declined"); }
  { const { files, p } = related(x, "BB", "r-declined"); svc.declineUpdate({ project: "BB", proposalId: p.id, expected: p.revisionSetDigest }); fs.rmSync(files[0].file); note("set declined, then a file removed", "BB", p.id, "declined"); }
  return want;
}
const strip = ({ project: _p, paths: _paths, receipt: _r, unavailableReason: _u, review: _v, declinable: _d, ...rest }: ProjectUpdateSummary): UpdateSummary => rest;

const states = make("states", true);
const want = everyState(states);

test("lists the same status listUpdates gives for every state, and they are the states the engine produces", () => {
  const all = states.service().listAllUpdates();
  assert.equal(all.updates.length, Object.keys(want).length);
  for (const [name, w] of Object.entries(want)) {
    const got = all.updates.find((u) => u.id === w.id);
    assert.ok(got, `${name} is listed`);
    assert.equal(got.project, w.project, name);
    assert.equal(got.status, w.status, `${name}: ${got.status}`);
  }
  for (const project of ["AA", "BB", "CC"]) {
    const legacy = states.service().listUpdates({ project });
    assert.deepEqual(all.updates.filter((u) => u.project === project).map(strip), legacy.updates, `${project}: the same summaries in the same order`);
  }
  assert.equal(all.total, ["AA", "BB", "CC"].reduce((n, k) => n + states.service().listUpdates({ project: k }).total, 0));
  assert.equal(all.truncated, false);
});

test("each summary carries every file of its record, a set's receipt, and the reason a record is unavailable", () => {
  const all = states.service().listAllUpdates().updates;
  const byId = (id: string) => all.find((u) => u.id === id)!;
  const isSet = (key: string) => key.startsWith("set");
  for (const [name, w] of Object.entries(want)) {
    const u = byId(w.id);
    assert.deepEqual(u.paths.length, isSet(name) ? 2 : 1, `${name}: ${u.paths.length} paths`);
    assert.equal(u.paths[0], u.path, `${name}: the first path is the summary's path`);
    assert.ok(u.paths.every((p) => /^projects\/[a-z]+\/[a-z0-9-]+\.md$/.test(p)), `${name}: content-relative paths`);
  }
  // A set's receipt is what separates "blocked" from "applied, then changed": both are status conflict.
  assert.equal(byId(want["set blocked"].id).receipt, undefined, "blocked: no receipt");
  assert.equal(byId(want["set changed since applied"].id).receipt, "applied", "changed since applied: a receipt");
  assert.equal(byId(want["set applied"].id).receipt, "applied");
  assert.equal(byId(want["set interrupted"].id).receipt, "intent");
  assert.equal(byId(want["set reconciled"].id).receipt, "reconciled");
  assert.equal(byId(want["set pending"].id).receipt, undefined);
  assert.equal(byId(want["single applied"].id).receipt, undefined, "a single file has no receipt field");
  // Unavailable says why, in the engine's words; every other record says nothing.
  assert.match(byId(want["source removed"].id).unavailableReason ?? "", /not available|can be updated/i);
  assert.ok(all.filter((u) => u.status !== "unavailable").every((u) => u.unavailableReason === undefined));
});

test("each summary carries what a decision is bound to, as getUpdate gives it for one record", () => {
  const all = states.service().listAllUpdates().updates;
  const of = (name: string) => all.find((u) => u.id === want[name].id)!.review;
  assert.deepEqual([of("single declined"), of("set declined, then a file removed")], [undefined, undefined], "decided: nothing to decide on");
  for (const u of all.filter((x) => x.status !== "unavailable" && x.status !== "declined")) {
    const one = states.service().getUpdate({ project: u.project, proposalId: u.id });
    assert.deepEqual([u.review?.set, u.review?.digest], "files" in one ? [true, one.revisionSetDigest] : [false, one.nextDigest]);
  }
  assert.equal(of("source removed"), undefined, "an unavailable record has nothing to decide on");
  assert.deepEqual(["single pending", "single blocked", "single interrupted", "set pending", "set blocked"].map((n) => of(n)!.changedElsewhere), [false, true, false, false, true]);
  assert.ok(of("single pending")!.complete && of("set pending")!.complete);
  // The engine refuses to propose a change longer than a review shows; a record that holds one all the same says so.
  const x = make("long");
  const { p } = single(x, "AA", "long");
  const file = path.join(x.stateDir, `${p.id}.json`), record = JSON.parse(read(file)) as { after: string };
  const after = record.after + "- A long line of notes.\n".repeat(1000);
  fs.writeFileSync(file, JSON.stringify({ ...record, after, nextDigest: hash(after) }));
  assert.equal(x.service().listAllUpdates().updates[0].review?.complete, false, "a change longer than a review shows");
});

test("records that can't be read are counted, and the others are listed", () => {
  const x = make("damaged");
  const { p } = single(x, "AA", "s-one");
  assert.equal("skipped" in x.service().listAllUpdates(), false);
  fs.writeFileSync(path.join(x.stateDir, `${randomUUID()}.json`), "{");
  const all = x.service().listAllUpdates();
  assert.deepEqual([all.updates.map((u) => u.id), all.total, all.skipped], [[p.id], 1, 1]);
});

test("whom an update reaches, for one file and for a set; an interrupted set names what a restore is bound to only while Reconcile can't settle it", () => {
  const x = make("reach"), svc = x.service(), reviewOf = (id: string) => x.service().listAllUpdates().updates.find((u) => u.id === id)!.review!;
  const own = single(x, "AA", "own"), one = x.addSource("AA", "one"), { files, p: set } = related(x, "AA", "set");
  x.registry.sources = x.registry.sources.map((s) => (s.id === one.id || s.id === files[1].id ? { ...s, sharedWith: ["CC", "BB"] } : s)); x.save();
  const shared = x.service().proposeUpdate({ project: "BB", sourceId: one.id, expectedDigest: hash(read(one.file)), text: read(one.file) + LINE, reason: "shared" });
  assert.deepEqual([own.p.id, shared.id, set.id].map((id) => reviewOf(id).sharedWith), [undefined, ["AA", "CC"], ["CC", "BB"]], "the others, also when the source is another project's");
  assert.deepEqual(x.service().getUpdate({ project: "AA", proposalId: set.id }).projects, ["AA", "CC", "BB"]);

  const [before, after] = [read(files[0].file), read(files[0].file) + LINE], write = (a: string, b: string) => { fs.writeFileSync(files[0].file, a); fs.writeFileSync(files[1].file, b); };
  assert.equal(reviewOf(set.id).unsettled, undefined, "nobody applied it");
  x.receipt(set.id, { status: "intent", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });
  assert.equal(reviewOf(set.id).unsettled, undefined, "none was written: Reconcile brings it back");
  write(after, after);
  assert.equal(reviewOf(set.id).unsettled, undefined, "all were written: Reconcile finishes it");
  for (const [a, b, n] of [[after, before, 1], [after, "Third text.\n", 2]] as const) {
    write(a, b);
    assert.equal(svc.reconcileUpdate({ project: "AA", proposalId: set.id }).status, "needs_decision");
    const back = svc.proposeRelatedRestore({ project: "AA", proposalId: set.id, expectedDigest: reviewOf(set.id).unsettled!, reason: "Back" });
    assert.deepEqual([[read(files[0].file), read(files[1].file)], "files" in back ? back.files.length : 1], [[a, b], n], "it proposes the files that differ, and writes none");
    if ("files" in back) svc.applyRelatedUpdate({ project: "AA", proposalId: back.id, reviewedDigest: back.revisionSetDigest, confirmed: true });
    else svc.applyUpdate({ project: "AA", proposalId: back.id, reviewedDigest: back.nextDigest, confirmed: true });
    assert.deepEqual([read(files[0].file), read(files[1].file), reviewOf(set.id).unsettled], [before, before, undefined]);
  }
  assert.equal(svc.reconcileUpdate({ project: "AA", proposalId: set.id }).status, "returned_to_review", "and then it waits again as it was proposed");
});
test("a file that several entries list: every project that reads it by any of them is named, whatever their order", () => {
  const x = make("twice"), rel = "vault/both.md", file = x.put(`content/${rel}`, "# Notes\nOriginal.\n");
  const own = { id: "own", path: rel, owner: "AA" }, theirs = { id: "theirs", path: rel, owner: "BB", sharedWith: ["AA"] }, wide = { id: "wide", path: rel, owner: "shared", availability: "global" };
  for (const [entries, others] of [[[own, theirs], ["BB"]], [[theirs, own], ["BB"]], [[own, wide], ["BB", "CC"]], [[{ ...wide, exceptProjects: ["CC"] }, own], ["BB"]], [[own], undefined]] as const) {
    x.registry.sources = entries.map((e) => ({ ...e })); x.save();
    const p = x.service().proposeUpdate({ project: "AA", sourceId: "own", expectedDigest: hash(read(file)), text: read(file) + LINE, reason: "both" });
    assert.deepEqual([[...p.projects].sort(), x.service().listAllUpdates({ only: p.id }).updates[0].review?.sharedWith?.sort()], [["AA", ...(others ?? [])], others], entries.map((e) => e.id).join(", "));
  }
});
test("a restore of an interrupted set holds exactly the old texts, so Reconcile brings the set back: other line endings, another id; a change too long to show says what to do", () => {
  const x = make("back"), { files, p: set } = related(x, "AA", "set"), scope = { project: "AA", proposalId: set.id };
  const before = read(files[0].file), after = before + LINE, crlf = (text: string) => text.replaceAll("\n", "\r\n");
  const halt = (a: string, b: string) => {
    x.receipt(set.id, { status: "intent", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });
    fs.writeFileSync(files[0].file, a); fs.writeFileSync(files[1].file, b);
    assert.equal(x.service().reconcileUpdate(scope).status, "needs_decision");
    return () => x.service().proposeRelatedRestore({ ...scope, expectedDigest: x.service().listAllUpdates({ only: set.id }).updates[0].review!.unsettled!, reason: "Back" });
  };
  const rename = () => { x.registry.sources = x.registry.sources.map((s) => (s.id === files[0].id ? { ...s, id: "another-id" } : s)); x.save(); };
  for (const [what, a, b, act] of [["another text", after, crlf("Third.\n")], ["the new text", before, crlf(after)], ["the old text", after, crlf(before)], ["another id", after, "Third.\n", rename], ["another id alone", after, before]] as [string, string, string, (() => void)?][]) {
    const propose = halt(a, b); act?.();
    const back = propose(), svc = x.service();
    if ("files" in back) svc.applyRelatedUpdate({ project: "AA", proposalId: back.id, reviewedDigest: back.revisionSetDigest, confirmed: true });
    else svc.applyUpdate({ project: "AA", proposalId: back.id, reviewedDigest: back.nextDigest, confirmed: true });
    assert.deepEqual([read(files[0].file), read(files[1].file), svc.reconcileUpdate(scope).status], [before, before, "returned_to_review"], what);
  }
  assert.throws(halt(after, "x".repeat(17_000)), (e) => e instanceof ProjectContextError && e.message === `The change back of "${files[1].rel}" is longer than a review shows. Put its old text back by hand, then reconcile the update.`);
});
test("a page is told beforehand of every restore that would be refused, and of no other", () => {
  const x = make("refusals"), svc = x.service(), LONG = "- A long line of notes.\n".repeat(1000);
  const one = single(x, "AA", "one"), set = related(x, "BB", "two"), [a, b] = set.files;
  svc.applyUpdate({ project: "AA", proposalId: one.p.id, reviewedDigest: one.p.nextDigest, confirmed: true });
  svc.applyRelatedUpdate({ project: "BB", proposalId: set.p.id, reviewedDigest: set.p.revisionSetDigest, confirmed: true });
  const [now, nowA, nowB] = [one.s.file, a.file, b.file].map(read), old = "# Notes\nOriginal.\n";
  const cases: [name: string, p: { project: string; id: string }, propose: "proposeRestore" | "proposeRelatedRestore", write: () => void, want: unknown][] = [
    ["as applied", one.p, "proposeRestore", () => {}, undefined],
    ["changed since", one.p, "proposeRestore", () => fs.writeFileSync(one.s.file, `${now}- Later.\n`), undefined],
    ["grown since", one.p, "proposeRestore", () => fs.writeFileSync(one.s.file, now + LONG), { why: "long", path: one.s.rel }],
    ["its old text", one.p, "proposeRestore", () => fs.writeFileSync(one.s.file, old), { why: "same" }],
    ["its old text with other line endings", one.p, "proposeRestore", () => fs.writeFileSync(one.s.file, old.replace(/\n/g, "\r\n")), { why: "same" }],
    ["gone", one.p, "proposeRestore", () => fs.rmSync(one.s.file), { why: "unavailable" }],
    ["a set as applied", set.p, "proposeRelatedRestore", () => {}, undefined],
    ["a set of which one file grew", set.p, "proposeRelatedRestore", () => fs.writeFileSync(b.file, nowB + LONG), { why: "long", path: b.rel }],
    ["a set of which one file is back", set.p, "proposeRelatedRestore", () => { fs.writeFileSync(a.file, old); fs.writeFileSync(b.file, nowB); }, undefined],
    ["a set that is back", set.p, "proposeRelatedRestore", () => fs.writeFileSync(b.file, old), { why: "same" }],
    ["a set without one file", set.p, "proposeRelatedRestore", () => { fs.writeFileSync(a.file, nowA); fs.rmSync(b.file); }, { why: "unavailable" }],
  ];
  for (const [name, { project, id }, propose, write, want] of cases) {
    write();
    const args = { project, proposalId: id }, stored = fs.readdirSync(x.stateDir).length;
    assert.deepEqual([svc.restoreRefusal(args), fs.readdirSync(x.stateDir).length], [want, stored], name);
    let expectedDigest = "0".repeat(64);
    try { const u = svc.getUpdate(args); expectedDigest = "files" in u ? u.currentRevisionSetDigest : u.currentDigest; } catch { /* a file is gone */ }
    const tried = outcome(() => svc[propose]({ ...args, expectedDigest, reason: "Back" }));
    assert.equal(Array.isArray(tried), want !== undefined, `${name}: ${JSON.stringify(tried)}`);
  }
});
test("undecided records nobody can decide are counted: unavailable ones and those of a project that is gone, never applied ones", () => {
  const x = make("undecided"), svc = x.service();
  const apply = (p: ReturnType<typeof single>["p"]) => svc.applyUpdate({ project: p.project, proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
  const waiting = single(x, "AA", "waits"), applied = single(x, "AA", "applied"), damaged = single(x, "AA", "damaged");
  const set = related(x, "AA", "set"), appliedSet = related(x, "AA", "applied-set");
  apply(applied.p); apply(damaged.p);
  svc.applyRelatedUpdate({ project: "AA", proposalId: appliedSet.p.id, reviewedDigest: appliedSet.p.revisionSetDigest, confirmed: true });
  const goneWaiting = single(x, "CC", "gone-waits"), goneApplied = single(x, "CC", "gone-applied"), goneBegun = single(x, "CC", "gone-begun"), goneSet = related(x, "CC", "gone-set");
  apply(goneApplied.p);
  x.receipt(goneBegun.p.id, { status: "intent", nextDigest: goneBegun.p.nextDigest });
  x.receipt(goneSet.p.id, { status: "intent", revisionSetDigest: goneSet.p.revisionSetDigest, files: goneSet.p.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });
  assert.equal("undecided" in x.service().listAllUpdates(), false, "everything can be shown");

  const move = (file: string) => fs.renameSync(file, `${file}.moved`);
  for (const file of [waiting.s.file, applied.s.file, damaged.s.file, set.files[0].file, appliedSet.files[0].file]) move(file);
  x.receipt(damaged.p.id, "not a receipt"); // it says nothing, so it doesn't count as applied
  const moved = x.service().listAllUpdates();
  assert.deepEqual(moved.undecided, { unavailable: 1, unregistered: 0 }, "the one with a damaged receipt");
  assert.deepEqual(moved.updates.flatMap((u) => (u.declinable ? [[u.id, u.declinable]] : [])).sort(), [[waiting.p.id, { digest: waiting.p.nextDigest, set: false, file: "gone" }], [set.p.id, { digest: set.p.revisionSetDigest, set: true, file: "gone" }]].sort(), "the single one and the set can still be declined");
  assert.equal(moved.updates.filter((u) => u.status === "unavailable").length, 5, "all five are listed as unavailable, as before");

  x.put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  x.registry.sources = x.registry.sources.filter((s) => s.owner !== "CC"); x.save();
  const removed = x.service().listAllUpdates();
  assert.deepEqual(removed.undecided, { unavailable: 1, unregistered: 1 }, "applying the set of the gone project was interrupted");
  const left = { digest: goneWaiting.p.nextDigest, set: false, file: "project" };
  assert.deepEqual(removed.updates.filter((u) => u.project === "CC").map((u) => [u.id, u.status, u.declinable]).sort(), [[goneWaiting.p.id, "unavailable", left], [goneBegun.p.id, "unavailable", { ...left, digest: goneBegun.p.nextDigest, begun: true }]].sort(), "what nobody decided can still be declined");
  for (const { p } of [waiting, set]) svc.declineUpdate({ project: "AA", proposalId: p.id, expected: "revisionSetDigest" in p ? p.revisionSetDigest : p.nextDigest });
  // Of a project that is gone only a decline is left: by its own key, as it was shown, and nothing else opens.
  const gone = { project: "CC", proposalId: goneWaiting.p.id }, digest = goneWaiting.p.nextDigest, held = read(goneWaiting.s.file);
  for (const [what, run] of Object.entries({
    get: () => svc.getUpdate(gone), apply: () => svc.applyUpdate({ ...gone, reviewedDigest: digest, confirmed: true }), restore: () => svc.proposeRestore({ ...gone, expectedDigest: digest, reason: "x" }), note: () => svc.askUpdateChanges({ ...gone, expected: digest, note: "x" }),
    "another revision": () => svc.declineUpdate({ ...gone, expected: hash("x") }), "another project": () => svc.declineUpdate({ ...gone, project: "AA", expected: digest }), "a set begun": () => svc.declineUpdate({ project: "CC", proposalId: goneSet.p.id, expected: goneSet.p.revisionSetDigest }),
  })) assert.throws(run, ProjectContextError, what);
  assert.ok(!fs.existsSync(path.join(x.stateDir, `${goneWaiting.p.id}.receipt.json`)), "nothing was written");
  for (const { p } of [goneWaiting, goneBegun]) assert.equal(svc.declineUpdate({ project: "CC", proposalId: p.id, expected: p.nextDigest }).status, "declined");
  assert.equal(read(goneWaiting.s.file), held, "its file stays as it is");
  assert.deepEqual(x.service().listAllUpdates().undecided, { unavailable: 1, unregistered: 1 });
  assert.ok(x.service().listAllUpdates().updates.every((u) => !u.declinable), "declined: nothing waits any more");
  assert.ok(!x.service().listAllUpdates().updates.some((u) => u.project === "CC") && !removed.updates.some((u) => u.id === goneApplied.p.id), "a decided one of it isn't listed, as before");
});

test("a record of a project that doesn't exist is listed to be declined, and no project reads it", () => {
  const x = make("unknown-project");
  const { p } = single(x, "AA", "s-one");
  const original = JSON.parse(read(path.join(x.stateDir, `${p.id}.json`)));
  const stray = randomUUID();
  fs.writeFileSync(path.join(x.stateDir, `${stray}.json`), JSON.stringify({ ...original, id: stray, project: "ZZ" }));
  const all = x.service().listAllUpdates();
  assert.deepEqual(all.updates.map((u) => [u.id, u.status, u.declinable?.file]).sort(), [[p.id, "proposed", undefined], [stray, "unavailable", "project"]].sort());
  assert.deepEqual([all.total, all.undecided], [2, undefined]);
  for (const project of ["AA", "ZZ"]) assert.throws(() => x.service().getUpdate({ project, proposalId: stray }), ProjectContextError, "no project reads it");
  assert.ok(!x.service().listUpdates({ project: "AA" }).updates.some((u) => u.id === stray));
});

test("one snapshot and no frontmatter discovery when the registry places every record; listUpdates builds many", () => {
  const x = make("counts", true);
  const svc = x.service();
  const ids: string[] = [];
  for (const [project, label] of [["AA", "one"], ["AA", "two"], ["BB", "three"], ["CC", "four"], ["CC", "five"]]) ids.push(single(x, project, label).p.id);
  ids.push(related(x, "BB", "set").p.id);
  const calls: boolean[] = [];
  let discoveries = 0;
  const all = x.service((d) => calls.push(d), () => discoveries++).listAllUpdates();
  assert.equal(all.updates.length, ids.length);
  assert.deepEqual(calls, [false], "exactly one snapshot, built without discovery");
  assert.equal(discoveries, 0, "and the discovery step itself never ran, though this registry enables it");
  const legacyCalls: boolean[] = [];
  let legacyDiscoveries = 0;
  const legacy = x.service((d) => legacyCalls.push(d), () => legacyDiscoveries++);
  for (const project of ["AA", "BB", "CC"]) legacy.listUpdates({ project });
  assert.deepEqual([legacyCalls.length, legacyDiscoveries], [3 + ids.length, 0], "listUpdates builds one per project and one per record");
  void svc;
});

/** What a read gives, or the code and the words of its refusal. */

test("one update is read with one snapshot, and with a second one only where the registry can't place a file", () => {
  const x = make("one", true), calls: boolean[] = [], looked: (string[] | undefined)[] = [];
  const counted = (run: () => unknown) => { calls.length = looked.length = 0; const got = outcome(run); return [got, [...calls], [...looked]] as const; };
  const svc = x.service((d) => calls.push(d), (only) => looked.push(only));
  const note = x.put("content/missions/2026-01-01-alpha/README.md", "---\nproject: AA\n---\n# Alpha\nOriginal.\n");
  const one = single(x, "AA", "one"), set = related(x, "BB", "set"), lost = related(x, "BB", "lost"), rel = "missions/2026-01-01-alpha/README.md";
  const found = x.service().proposeUpdate({ project: "AA", sourceId: "2026-01-01-alpha", expectedDigest: hash(read(note)), text: read(note) + LINE, reason: "discovered" });
  fs.rmSync(lost.files[1].file);
  for (const { p } of [one, set]) assert.deepEqual(counted(() => svc.getUpdate({ project: p.project, proposalId: p.id })).slice(1), [[false], []], "listed in the registry");
  const [got, ...cost] = counted(() => svc.getUpdate({ project: "AA", proposalId: found.id }));
  assert.deepEqual([(got as { status: string }).status, ...cost], ["proposed", [false, true], [[rel]]]);
  const [refused, ...tried] = counted(() => svc.getUpdate({ project: "BB", proposalId: lost.p.id }));
  assert.deepEqual([(refused as string[])[0], ...tried], ["update_unavailable", [false, true], [lost.p.files.map((f) => f.path)]], "a file that is gone costs no more");
  const [alone, ...listing] = counted(() => svc.listAllUpdates({ only: found.id }));
  assert.deepEqual([(alone as { updates: unknown[] }).updates.length, ...listing], [1, [false, true], [[rel]]], "and listed alone the same way");
});

test("looking for the updates' files alone says what the whole discovery says, wherever they lie, and one update alone what the list says", () => {
  const same = (x: Fixture, label: string) => {
    const all = x.service().listAllUpdates();
    for (const u of all.updates) {
      const what = `${label}: ${u.reason}`, one = outcome(() => x.service().getUpdate({ project: u.project, proposalId: u.id })) as { status?: string };
      assert.deepEqual(x.service().listAllUpdates({ only: u.id }).updates, [u], what);
      assert.equal(one.status ?? "unavailable", u.status, what);
      // The overview of a project is read with the whole discovery.
      const whole = x.service().context({ project: u.project, maxChars: 16000 }), seen = whole.mode === "overview" ? whole.results.map((r) => r.source.path) : [];
      if (u.status !== "declined") assert.equal(u.paths.every((p) => seen.includes(p)), u.status !== "unavailable", what);
    }
    return Object.fromEntries(all.updates.map((u) => [u.reason, u.status]));
  };
  assert.equal(Object.keys(same(states, "states")).length, Object.keys(want).length);

  const x = make("places", true), tagged = (project: string, title: string) => `---\nproject: ${project}\n---\n# ${title}\n`;
  const files: Record<string, string> = {
    "missions/m-1/README.md": tagged("AA", "Mission"), "missions/m-1/sessions/s-1/summary.md": "# Takes the project of its mission\n", "missions/m-1/sessions/s-2/summary.md": tagged("AA", "Has its own"),
    "missions/m-1/sessions/s-3/summary.md": "# Beside the others\n", "missions/none/sessions/s-1/summary.md": tagged("AA", "Its mission has none"), "projects/aa/deep/er/README.md": tagged("AA", "Deep"),
    "missions/other/README.md": tagged("BB", "Another project's"), "missions/other/sessions/s-1/summary.md": tagged("AA", "In another project's mission"),
  };
  for (const [rel, text] of Object.entries(files)) x.put(`content/${rel}`, text);
  const overview = x.service().context({ project: "AA" });
  const sources = overview.mode === "overview" ? overview.results.map((r) => r.source) : [];
  const own = Object.keys(files).filter((rel) => rel !== "missions/other/README.md");
  for (const rel of own) {
    const source = sources.find((s) => s.path === rel);
    assert.ok(source, `${rel} is found`);
    x.service().proposeUpdate({ project: "AA", sourceId: source.id, expectedDigest: hash(files[rel]), text: files[rel] + LINE, reason: rel });
  }
  const all = (status: string) => Object.fromEntries(own.map((rel) => [rel, status]));
  assert.deepEqual(same(x, "found"), all("proposed"));
  x.put("content/missions/m-1/README.md", tagged("BB", "Mission"));
  assert.deepEqual(same(x, "the mission changed its project"), { ...all("proposed"), "missions/m-1/README.md": "unavailable", "missions/m-1/sessions/s-1/summary.md": "unavailable", "missions/m-1/sessions/s-3/summary.md": "unavailable" });
  x.registry.discover.frontmatter = false; x.save();
  assert.deepEqual(same(x, "nothing is discovered"), all("unavailable"));
});

test("beyond the limits of a discovery nothing is offered that Apply would refuse: it says why, can be declined, and a file listed in the registry brings it back", () => {
  const x = make("beyond", true), tagged = (title: string) => `---\nproject: AA\n---\n# ${title}\nOriginal.\n`;
  const late = (name: string) => { const rel = `vault/${name}/README.md`, file = x.put(`content/${rel}`, tagged(name)); return { sourceId: name, rel, file, expectedDigest: hash(read(file)), text: read(file) + LINE }; };
  const propose = (name: string) => { const { rel, file, ...args } = late(name); return { rel, file, p: x.service().proposeUpdate({ project: "AA", reason: name, ...args }) }; };
  const waits = propose("waits"), begun = propose("begun"), other = propose("other"), done = propose("done"), changed = propose("changed"), drifted = propose("drifted");
  const pair = [late("set-a"), late("set-b")], set = x.service().proposeRelatedUpdate({ project: "AA", reason: "set", files: pair.map(({ sourceId, expectedDigest, text }) => ({ sourceId, expectedDigest, text })) });
  const apply = ({ p }: typeof waits) => x.service().applyUpdate({ project: "AA", proposalId: p.id, reviewedDigest: p.nextDigest, confirmed: true });
  apply(done);
  for (const { p } of [begun, drifted]) x.receipt(p.id, { status: "intent", nextDigest: p.nextDigest });
  fs.appendFileSync(begun.file, LINE); // written, and stopped before its receipt said so
  fs.appendFileSync(drifted.file, "- neither text\n");
  x.receipt(set.id, { status: "intent", revisionSetDigest: set.revisionSetDigest, files: set.files.map((f) => ({ path: f.path, nextDigest: f.nextDigest, outcome: "pending" })) });
  fs.appendFileSync(changed.file, "- an edit made elsewhere\n");

  const looked: (string[] | undefined)[] = [];
  const list = () => { looked.length = 0; const all = x.service(undefined, (only) => looked.push(only)).listAllUpdates(); return { ...all, states: Object.fromEntries(all.updates.map((u) => [u.reason, u.declinable ? [u.status, u.declinable.file, !!u.declinable.begun] : u.status])) }; };
  const near = { waits: "proposed", begun: "interrupted", other: "proposed", done: "applied", changed: "conflict", drifted: "interrupted", set: "interrupted" };
  // Sorted before vault/, so a whole discovery takes them first. The eight files above count as well.
  let made = 0;
  const fill = (heads: number) => { while (made + 8 < heads) x.put(`content/missions/m-${made++}/README.md`, tagged("Filler")); };
  fill(1999);
  assert.deepEqual([list().states, looked.map((only) => only?.length)], [near, [8]], "surely within the limits: no whole discovery");
  fill(2000);
  assert.deepEqual([list().states, looked.map((only) => only?.length)], [near, [8, undefined]], "near them the whole one says it, made once");

  fill(2010);
  const far = list(), out = (begun: boolean) => ["unavailable", "beyond", begun], WHY = /more files than one discovery looks through.* List that file in project-context\.yaml first\.$/;
  assert.deepEqual([far.states, far.undecided, looked.length], [{ ...near, waits: out(false), begun: out(true), other: out(false), set: "unavailable" }, { unavailable: 0, unregistered: 0, beyond: [set.id] }, 2], "one whose file was changed since says that: listing the file wouldn't help it");
  assert.deepEqual(x.service().listUpdates({ project: "AA" }).updates, far.updates.map(strip), "listUpdates says the same");
  const restore = () => x.service().proposeRestore({ project: "AA", proposalId: done.p.id, expectedDigest: done.p.nextDigest, reason: "Back" });
  const refused = () => x.service().restoreRefusal({ project: "AA", proposalId: done.p.id });
  assert.deepEqual([refused(), (outcome(restore) as string[])[0]], [{ why: "beyond" }, "update_unavailable"], "of an applied one there the page is told that a restore would be refused");
  const before = [waits, begun, other].map(({ file }) => read(file));
  for (const u of far.updates.filter((u) => u.status === "unavailable")) {
    assert.match(u.unavailableReason ?? "", WHY);
    assert.deepEqual([u.review, u.receipt, u.appliedAt, outcome(() => x.service().getUpdate({ project: "AA", proposalId: u.id }))], [undefined, undefined, undefined, ["update_unavailable", u.unavailableReason]]);
  }
  for (const u of [waits, begun]) assert.equal((outcome(() => apply(u)) as string[])[0], "update_unavailable", "that is what Apply says");
  assert.ok(!fs.existsSync(path.join(x.stateDir, `${waits.p.id}.receipt.json`)));
  assert.equal(x.service().getUpdate({ project: "AA", proposalId: done.p.id }).status, "applied", "a decided one is read as before");

  const decline = (id: string, expected: string) => x.service().declineUpdate({ project: "AA", proposalId: id, expected }).declined.warning;
  const HALF = "Applying it had begun, so part of it may be written.";
  assert.deepEqual([waits, begun, drifted].map(({ p }) => decline(p.id, p.nextDigest)), [undefined, HALF, HALF]);
  assert.throws(() => decline(set.id, set.revisionSetDigest), /reconcile/, "part of a set may be written, so it stays named until it is reconciled");
  assert.deepEqual([waits, begun, other].map(({ file }) => read(file)), before, "nothing was written");

  for (const { sourceId, rel } of [...pair, { sourceId: "other", rel: other.rel }, { sourceId: "done", rel: done.rel }]) x.registry.sources.push({ id: `listed-${sourceId}`, path: rel, owner: "AA" });
  x.save();
  assert.deepEqual(list().states, { ...near, waits: "declined", begun: "declined", drifted: "declined" }, "what the sentence says helps");
  assert.equal(x.service().reconcileUpdate({ project: "AA", proposalId: set.id }).status, "returned_to_review");
  assert.equal(apply(other).status, "applied");
  assert.deepEqual([refused(), restore().status], [undefined, "proposed"]);
});

test("listed alone, the numbers are about that update: another one that is damaged says nothing", () => {
  const x = make("only"), { p } = single(x, "AA", "one"), gone = single(x, "CC", "gone"), bad = randomUUID();
  fs.writeFileSync(path.join(x.stateDir, `${bad}.json`), "{");
  x.put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n  - {key: BB, name: Beacon}\n");
  x.registry.sources = x.registry.sources.filter((s) => s.owner !== "CC"); x.save();
  const only = (id: string) => { const { updates, ...rest } = x.service().listAllUpdates({ only: id }); return [updates.map((u) => u.id), rest]; };
  assert.deepEqual(only(p.id), [[p.id], { total: 1, truncated: false }]);
  assert.deepEqual(only(bad), [[], { total: 0, truncated: false, skipped: 1 }]);
  assert.deepEqual(only(gone.p.id), [[gone.p.id], { total: 1, truncated: false }], "its project is gone: it can be declined");
  x.receipt(gone.p.id, "not a receipt");
  assert.deepEqual(only(gone.p.id), [[], { total: 0, truncated: false, undecided: { unavailable: 0, unregistered: 0, unregisteredDamaged: 1 } }]);
  for (const none of [randomUUID(), "", "../settings", `${p.id}.receipt`]) assert.deepEqual(only(none), [[], { total: 0, truncated: false }], none);
});

test("records the registry cannot place cost one discovered snapshot in all, however many there are", () => {
  const x = make("lazy", true);
  single(x, "AA", "kept");
  const gone = ["g1", "g2", "g3", "g4"].map((label) => single(x, "BB", label));
  x.registry.sources = x.registry.sources.filter((item) => !gone.some((g) => g.s.id === item.id)); x.save();
  const calls: boolean[] = [];
  const looked: (string[] | undefined)[] = [];
  const all = x.service((d) => calls.push(d), (only) => looked.push(only)).listAllUpdates();
  assert.equal(all.updates.filter((u) => u.status === "unavailable").length, 4);
  assert.equal(calls.filter((d) => !d).length, 1, "one registry snapshot");
  assert.equal(calls.filter((d) => d).length, 1, "one discovered snapshot, not one per record");
  assert.deepEqual(looked.map((only) => only?.sort()), [all.updates.map((u) => u.path).sort()], "and the discovery step ran once, for the files of the listed updates");
});

test("a record on a frontmatter-discovered source is listed with the same status as listUpdates", () => {
  const x = make("discovered", true);
  const file = x.put("content/missions/2026-01-01-alpha/README.md", "---\nstatus: active\nproject: AA\n---\n# Alpha\nOriginal.\n");
  const p = x.service().proposeUpdate({ project: "AA", sourceId: "2026-01-01-alpha", expectedDigest: hash(read(file)), text: `${read(file)}${LINE}`, reason: "on a discovered source" });
  const calls: boolean[] = [];
  const all = x.service((d) => calls.push(d)).listAllUpdates();
  assert.deepEqual(all.updates.map((u) => [u.id, u.status]), [[p.id, "proposed"]]);
  assert.deepEqual(all.updates.map(strip), x.service().listUpdates({ project: "AA" }).updates);
  assert.equal(calls.filter((d) => d).length, 1, "the discovered snapshot is built once, because the registry cannot place the record");
});

{
  // The form for a caller that mustn't hold the process, with the file heads it keeps between calls.
  const x = make("in-pieces", true);
  const note = (title: string) => `---\nstatus: active\nproject: AA\n---\n# ${title}\n`;
  const file = x.put("content/missions/2026-01-01-alpha/README.md", note("Alpha"));
  x.service().proposeUpdate({ project: "AA", sourceId: "2026-01-01-alpha", expectedDigest: hash(read(file)), text: `${read(file)}${LINE}`, reason: "in pieces" });
  const heads = new Map();
  const first = await x.service().listAllUpdatesAsync({ heads });
  const kept = await x.service().listAllUpdatesAsync({ heads });
  fs.writeFileSync(file, note("Alpha").replace("project: AA", "project: BB"));
  const changed = await x.service().listAllUpdatesAsync({ heads });
  test("the form that gives the turn back lists the same, and reads a changed head again", () => {
    assert.ok(heads.size > 0);
    assert.deepEqual(kept, first);
    assert.deepEqual(first.updates.map((u) => u.status), ["proposed"]);
    assert.deepEqual(changed, x.service().listAllUpdates());
    assert.deepEqual(changed.updates.map((u) => u.status), ["unavailable"], "the file is another project's now");
  });
}

test("for a caller that shows only what waits: all that can wait is listed as before, and no declined one and no single applied one", () => {
  const all = states.service().listAllUpdates(), open = states.service().listAllUpdates({ open: true });
  const idOf = (name: string) => want[name]!.id;
  const out = ["single applied", "single applied, then edited", "single declined", "set declined, then a file removed"].map(idOf);
  assert.deepEqual(open.updates, all.updates.filter((u) => !out.includes(u.id)));
  assert.equal(all.total - open.total, out.length);
  assert.deepEqual([open.undecided, open.skipped, open.truncated], [all.undecided, all.skipped, all.truncated]);
});

test("a service that is given the heads of earlier reads finds a new, a changed and a removed document like one without them", () => {
  const x = make("kept-heads", true);
  const note = (project: string, title: string) => `---\nstatus: active\nproject: ${project}\n---\n# ${title}\n`;
  const file = x.put("content/missions/2026-01-01-alpha/README.md", note("AA", "Alpha"));
  const heads = new Map();
  const kept = () => createProjectContextService({ workspaceRoot: x.root, heads }).get("AA").sources.map((s) => s.title);
  const fresh = () => x.service().get("AA").sources.map((s) => s.title);
  assert.deepEqual(kept(), ["Alpha"]);
  assert.equal(heads.size, 1);
  const other = x.put("content/missions/2026-01-02-beta/README.md", note("AA", "Beta"));
  assert.deepEqual(kept(), fresh());
  assert.equal(kept().length, 2);
  fs.writeFileSync(file, note("AA", "Alpha, renamed"));
  assert.deepEqual(kept(), fresh());
  assert.ok(kept().includes("Alpha, renamed"));
  // Another file of the same size and date takes its place: a copy that keeps the date does this.
  const before = fs.statSync(file), swap = x.put("content/missions/2026-01-01-alpha/swap.md", note("BB", "Alpha, renamed"));
  fs.utimesSync(swap, before.atime, before.mtime);
  fs.renameSync(swap, file);
  assert.equal(fs.statSync(file).size, before.size);
  assert.deepEqual([kept(), fresh()], [["Beta"], ["Beta"]]);
  // The right to read is taken, which leaves date and size alone. Root and Windows read it all the same.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    const all = () => createProjectContextService({ workspaceRoot: x.root, heads }).get("AA");
    fs.chmodSync(other, 0);
    assert.deepEqual([all().sources.length, all().discoveryTruncated, x.service().get("AA").discoveryTruncated], [0, true, true]);
    fs.chmodSync(other, 0o600);
    assert.equal(all().sources.length, 1);
  }
  fs.writeFileSync(file, note("BB", "Alpha, moved"));
  fs.rmSync(other);
  assert.deepEqual([kept(), fresh()], [[], []]);
});

test("a failed snapshot fails the listing with the error listUpdates gives; it is never an empty list", () => {
  const code = (run: () => unknown): string => {
    try { run(); } catch (e) { assert.ok(e instanceof ProjectContextError, String(e)); return e.code; }
    return assert.fail("it did not throw");
  };
  const breakers: Record<string, (x: Fixture) => void> = {
    "a registry that does not parse": (x) => { x.put("project-context.yaml", "version: 2\nsources: nope\n"); },
    "a registry source whose owner is not a project": (x) => { x.registry.sources.push({ id: "stray", path: "projects/aa/stray.md", owner: "ZZ" }); x.save(); },
    "a settings file that does not parse": (x) => { x.put("content/tasks/settings.yaml", "projects: [unclosed\n"); },
    "a content folder that is a junction": (x) => {
      const real = path.join(x.root, "content-real");
      fs.renameSync(path.join(x.root, "content"), real);
      fs.symlinkSync(real, path.join(x.root, "content"), process.platform === "win32" ? "junction" : "dir");
    },
  };
  let n = 0;
  for (const [name, breakIt] of Object.entries(breakers)) {
    const x = make(`broken-${++n}`);
    single(x, "AA", "kept");
    assert.equal(x.service().listAllUpdates().updates.length, 1, `${name}: it lists before the break`);
    breakIt(x);
    const all = code(() => x.service().listAllUpdates());
    assert.equal(all, code(() => x.service().listUpdates({ project: "AA" })), `${name}: the same error as listUpdates (${all})`);
  }
});

test("orphan records and hundreds of task files cost almost nothing: no per-record project lookup", () => {
  const x = make("orphans", true);
  for (let i = 0; i < 300; i++) {
    const id = `T-${String(i + 1).padStart(4, "0")}`;
    x.put(`content/tasks/${id}-note.md`, `---\nid: ${id}\ntitle: Task ${i}\nproject: LEGACY${i % 7}\nstatus: open\n---\nBody ${i}\n`);
  }
  const kept = [single(x, "AA", "k1").p.id, single(x, "BB", "k2").p.id];
  const original = JSON.parse(read(path.join(x.stateDir, `${kept[0]}.json`)));
  for (let i = 0; i < 60; i++) {
    const id = randomUUID();
    fs.writeFileSync(path.join(x.stateDir, `${id}.json`), JSON.stringify({ ...original, id, project: `GONE${i % 20}` }));
  }
  const calls: boolean[] = [];
  const started = performance.now();
  const all = x.service((d) => calls.push(d)).listAllUpdates();
  const ms = performance.now() - started;
  assert.deepEqual(all.updates.filter((u) => u.declinable?.file !== "project").map((u) => u.id).sort(), [...kept].sort());
  assert.deepEqual([all.updates.length, all.total], [62, 62], "the 60 orphans are listed to be declined");
  assert.deepEqual(calls, [false]);
  assert.ok(ms < 3000, `60 orphan records beside 300 task files took ${Math.round(ms)} ms (a project lookup per orphan re-reads every task file)`);
});

test("a record stored under an alias, from before a rename, is listed only to be declined; listUpdates never shows it", () => {
  const x = make("alias");
  x.registry.projects.AA = { aliases: ["AAOLD"] }; x.save();
  const { p } = single(x, "AA", "kept");
  const original = JSON.parse(read(path.join(x.stateDir, `${p.id}.json`)));
  const viaAlias = randomUUID();
  fs.writeFileSync(path.join(x.stateDir, `${viaAlias}.json`), JSON.stringify({ ...original, id: viaAlias, project: "AAOLD" }));
  const all = x.service().listAllUpdates();
  assert.deepEqual(all.updates.map((u) => [u.id, u.declinable?.file]).sort(), [[p.id, undefined], [viaAlias, "project"]].sort());
  const stored = x.service().getStoredUpdate({ project: "AAOLD", proposalId: viaAlias });
  assert.throws(() => x.service().declineUpdate({ project: "AA", proposalId: viaAlias, expected: stored.digest }), ProjectContextError, "only by the key it was stored with");
  assert.equal(x.service().getStoredUpdate({ project: "AAOLD", proposalId: p.id }).id, p.id, "the alias still finds the project's own");
  assert.deepEqual(x.service().listUpdates({ project: "AA" }).updates.map((u) => u.id), [p.id], "listUpdates for the key does not show it");
  assert.deepEqual(x.service().listUpdates({ project: "AAOLD" }).updates.map((u) => u.id), [p.id], "nor for the alias");
});

test("read-only: no file is written, locked or recovered", () => {
  const before = fs.readdirSync(states.stateDir).sort().map((n) => `${n}:${fs.statSync(path.join(states.stateDir, n)).mtimeMs}`);
  states.service().listAllUpdates();
  const after = fs.readdirSync(states.stateDir).sort().map((n) => `${n}:${fs.statSync(path.join(states.stateDir, n)).mtimeMs}`);
  assert.deepEqual(after, before);
  assert.ok(!after.some((n) => n.includes(".lock")), "no lock was left");
});

test("limit and truncation; no state folder is an empty list", () => {
  const x = make("limit");
  for (let i = 0; i < 6; i++) single(x, "AA", `l${i}`);
  const two = x.service().listAllUpdates({ limit: 2 });
  assert.equal(two.updates.length, 2);
  assert.equal(two.total, 6);
  assert.equal(two.truncated, true);
  assert.equal(x.service().listAllUpdates().truncated, false);
  const empty = make("empty").service().listAllUpdates();
  assert.deepEqual(empty, { updates: [], total: 0, truncated: false });
});

test("many records: one snapshot and well under a second or two, where listUpdates builds one for each", () => {
  const x = make("many", true);
  const n = 90;
  for (let i = 0; i < n; i++) single(x, ["AA", "BB", "CC"][i % 3], `m${i}`);
  const calls: boolean[] = [];
  const started = performance.now();
  const all = x.service((d) => calls.push(d)).listAllUpdates({ limit: 500 });
  const ms = performance.now() - started;
  assert.equal(all.updates.length, n);
  assert.deepEqual(calls, [false]);
  assert.ok(ms < 3000, `listing ${n} records took ${Math.round(ms)} ms`);
  const legacyCalls: boolean[] = [];
  const legacy = x.service((d) => legacyCalls.push(d));
  for (const project of ["AA", "BB", "CC"]) legacy.listUpdates({ project, limit: 200 });
  assert.equal(legacyCalls.length, 3 + n, "listUpdates builds one for each project and each record");
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${count} listAllUpdates checks passed`);
