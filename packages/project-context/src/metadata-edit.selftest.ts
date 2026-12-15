// Self-test (contract I1-I3): the project metadata writer edits the manifest in place.
// Comments, key order, untouched lines and the line ending survive; null removes an optional field;
// a stale revision and a shadowing alias are refused; an invalid result writes nothing.
// Run: node --import tsx src/metadata-edit.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectRegistryError, readProjectDocuments, updateProjectMetadata } from "@dodd/core-lib/project-identity";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-metadata-")));
const file = (slug: string) => path.join(root, "content/projects", slug, "project.yaml");
const put = (slug: string, text: string) => {
  fs.mkdirSync(path.dirname(file(slug)), { recursive: true });
  fs.writeFileSync(file(slug), text);
};
const revision = (key: string) => readProjectDocuments(root, () => {}).canonical.find(({ manifest }) => manifest.key === key)!.revision;
const fails = (fn: () => unknown, code: string) => assert.throws(fn, (e) => e instanceof ProjectRegistryError && e.code === code, code);

const long = "A long purpose that is deliberately wider than eighty columns so a re-serialiser that folds long lines would rewrite it.";
const original = `# Atlas manifest: edited by hand, with notes.
version: 1
key: ATL

name: Atlas   # the display name
status: active
kind: software
purpose: ${long}
aliases: [atlas-core, "Atlas Platform"]  # old names

# Look and feel.
branding:
  logo: assets/logo.svg
  accent: "#336699"
  fonts:
    display: Space Grotesk
    mono: JetBrains Mono
ui:
  defaultTab: overview
  nav:
    - { id: report, label: Weekly report, path: reports/weekly.html }
packs:
  worktrees:
    verify: [quick, full]   # kept as written
`;
put("atlas", original);
put("beacon", "version: 1\nkey: BCN\nname: Beacon\n");

// I1: untouched lines keep their bytes, comments and order.
let record = updateProjectMetadata(root, "ATL", { name: "Atlas Platform 2", branding: { accent: "#112233", logo: null, fonts: { mono: null } }, kind: null, ui: { defaultTab: "report" } }, revision("ATL"));
const expected = original
  .replace("name: Atlas   # the display name", "name: Atlas Platform 2   # the display name")
  .replace("kind: software\n", "")
  .replace('aliases: [atlas-core, "Atlas Platform"]  # old names', 'aliases: [atlas-core, Atlas Platform, Atlas]  # old names')
  .replace("  logo: assets/logo.svg\n", "")
  .replace('accent: "#336699"', 'accent: "#112233"')
  .replace("    mono: JetBrains Mono\n", "")
  .replace("defaultTab: overview", "defaultTab: report");
const after = fs.readFileSync(file("atlas"), "utf8");
assert.equal(after, expected, "every untouched line is byte-identical: comments, blank lines, quoting, flow style, the long scalar");
assert.deepEqual(record.manifest.aliases, ["atlas-core", "Atlas Platform", "Atlas"], "the old name is kept as an alias");
assert.equal(record.manifest.kind, undefined);
assert.deepEqual(record.manifest.branding, { accent: "#112233", fonts: { display: "Space Grotesk" } });
assert.equal(record.manifest.ui?.defaultTab, "report");
assert.equal(record.manifest.ui?.nav?.[0].id, "report");

// null empties a map: the emptied branding block goes away rather than staying as {}.
record = updateProjectMetadata(root, "ATL", { branding: null, ui: { defaultTab: null }, status: "paused" }, record.revision);
const bare = fs.readFileSync(file("atlas"), "utf8");
assert.doesNotMatch(bare, /branding|defaultTab/);
assert.match(bare, /^status: paused$/m);
assert.match(bare, /^ui:\n {2}nav:/m);
assert.equal(record.manifest.branding, undefined);

// I1 again, with Windows line endings: the file keeps them.
put("relay", "# Relay\r\nversion: 1\r\nkey: RLY\r\nname: Relay\r\npurpose: Webhooks\r\n");
updateProjectMetadata(root, "RLY", { purpose: "Webhook signing" }, revision("RLY"));
assert.equal(fs.readFileSync(file("relay"), "utf8"), "# Relay\r\nversion: 1\r\nkey: RLY\r\nname: Relay\r\npurpose: Webhook signing\r\n");

// I2: a list replaces the list, and keys the file lacks are appended.
record = updateProjectMetadata(root, "BCN", { aliases: ["signal"], purpose: "Uptime", branding: { fonts: { body: "Inter" } } }, revision("BCN"));
assert.deepEqual(record.manifest.aliases, ["signal"]);
assert.equal(fs.readFileSync(file("beacon"), "utf8"), "version: 1\nkey: BCN\nname: Beacon\npurpose: Uptime\nbranding:\n  fonts:\n    body: Inter\naliases:\n  - signal\n");

// A flow map is merged as a value (rewritten on its own line, comment kept); a scalar is replaced in place.
put("ledger", "version: 1\nkey: LDG\nname: Ledger\nstatus: active\nbranding: { accent: \"#445566\" }  # flow\n");
updateProjectMetadata(root, "LDG", { status: "archived", branding: { accent: null, fonts: { body: "Inter" } } }, revision("LDG"));
assert.equal(fs.readFileSync(file("ledger"), "utf8"), "version: 1\nkey: LDG\nname: Ledger\nstatus: archived\nbranding:  # flow\n  fonts:\n    body: Inter\n");

// A block aliases list that grows keeps its items, comments and style (the new name is appended in place).
put("quill", "version: 1\nkey: QLL\nname: Quill\naliases:\n  # former names\n  - ink  # the first one\n  - pen\nstatus: active\n");
updateProjectMetadata(root, "QLL", { name: "Quill Press" }, revision("QLL"));
assert.equal(fs.readFileSync(file("quill"), "utf8"), "version: 1\nkey: QLL\nname: Quill Press\naliases:\n  # former names\n  - ink  # the first one\n  - pen\n  - Quill\nstatus: active\n");

// A byte-order mark is stripped for the patch and put back; the edit is not off by one.
put("orbit", "\uFEFFversion: 1\nkey: ORB\nname: Orbit\n");
updateProjectMetadata(root, "ORB", { status: "paused", purpose: "Mobile" }, revision("ORB"));
assert.equal(fs.readFileSync(file("orbit"), "utf8"), "\uFEFFversion: 1\nkey: ORB\nname: Orbit\nstatus: paused\npurpose: Mobile\n");
updateProjectMetadata(root, "ORB", { purpose: null }, revision("ORB"));
assert.equal(fs.readFileSync(file("orbit"), "utf8"), "\uFEFFversion: 1\nkey: ORB\nname: Orbit\nstatus: paused\n");

// The revision is checked against the very bytes that are patched: a file edited after it was read is stale.
const seen = revision("ORB");
fs.appendFileSync(file("orbit"), "# edited elsewhere\n");
fails(() => updateProjectMetadata(root, "ORB", { status: "active" }, seen), "conflict");
assert.equal((() => { try { updateProjectMetadata(root, "ORB", { status: "active" }, seen); } catch (e) { return (e as ProjectRegistryError).reason; } })(), "stale");

// Another project's invalid file does not block an edit: only this file is written, the bad one is named, and
// what can be read from it still counts. Names and aliases wait while its key cannot be read.
put("broken", "version: 1\nkey: BRK\nname: Broken\naliases: [stash]\nbranding:\n  accent: red\n");
const brokenBefore = fs.readFileSync(file("broken"), "utf8");
record = updateProjectMetadata(root, "BCN", { purpose: "Uptime beacons" }, revision("BCN"));
assert.deepEqual(record.warnings, ["content/projects/broken/project.yaml"]);
assert.equal(record.manifest.purpose, "Uptime beacons");
assert.equal(fs.readFileSync(file("broken"), "utf8"), brokenBefore, "an invalid file is never written");
const reason = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as ProjectRegistryError).reason; } };
assert.equal(reason(() => updateProjectMetadata(root, "BCN", { aliases: ["BRK"] }, revision("BCN"))), "shadow", "a key read from the invalid file");
assert.equal(reason(() => updateProjectMetadata(root, "BCN", { aliases: ["stash"] }, revision("BCN"))), "shadow", "an alias read from the invalid file");
put("headless", "version: 1\nname: No key here\n");
assert.equal(reason(() => updateProjectMetadata(root, "BCN", { name: "Beacon 2" }, revision("BCN"))), "unreadable-identity");
assert.equal(reason(() => updateProjectMetadata(root, "BCN", { aliases: ["lamp"] }, revision("BCN"))), "unreadable-identity");
record = updateProjectMetadata(root, "BCN", { status: "paused", branding: { accent: "#445566" } }, revision("BCN"));
assert.equal(record.manifest.status, "paused", "other fields still save");
assert.equal(record.warnings.length, 2);
fs.rmSync(path.join(root, "content/projects/broken"), { recursive: true });
fs.rmSync(path.join(root, "content/projects/headless"), { recursive: true });

// I3: refusals write nothing.
const before = fs.readFileSync(file("beacon"), "utf8");
fails(() => updateProjectMetadata(root, "BCN", { name: "Stale" }, "0".repeat(64)), "conflict");
fails(() => updateProjectMetadata(root, "BCN", { aliases: ["ATL"] }, revision("BCN")), "conflict");
fails(() => updateProjectMetadata(root, "BCN", { branding: { accent: "red" } }, revision("BCN")), "invalid");
fails(() => updateProjectMetadata(root, "BCN", { name: null } as never, revision("BCN")), "invalid");
fails(() => updateProjectMetadata(root, "BCN", { key: "OTH" } as never, revision("BCN")), "invalid");
fails(() => updateProjectMetadata(root, "BCN", { ui: { nav: [] } } as never, revision("BCN")), "invalid");
fails(() => updateProjectMetadata(root, "NOPE", { name: "x" }, revision("BCN")), "conflict");
assert.equal(fs.readFileSync(file("beacon"), "utf8"), before);

fs.rmSync(root, { recursive: true, force: true });
console.log("metadata-edit selftest: passed");
