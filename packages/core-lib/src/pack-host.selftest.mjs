// Selftest for the pack host contract: node packages/core-lib/src/pack-host.selftest.mjs
// Synthetic manifests, locks and bytes in the OS temp folder; nothing real is read.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_SOURCE,
  PACKS_LOCK_SCHEMA,
  PACKS_LOCK_SCHEMAS,
  TRUSTED_SOURCES,
  artifactIdentityOf,
  checkHostCompatibility,
  chooseVersion,
  parsePackManifest,
  parsePacksLock,
  planDisable,
  readPackManifestFile,
  readPacksLockFile,
  resolvePacks,
  stringifyPacksLock,
  verifyArtifact,
} from "./pack-host.mjs";
import { FEED_MANIFEST_YAML, HOST_0_50, bytesOf, installedOf, lockOf, manifest } from "./fixtures/pack-host-fixture.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}
const codes = (r) => r.errors.map((e) => e.code);
const state = (res, id) => res.packs.get(id)?.state;
const reasonCodes = (res, id) => res.packs.get(id).reasons.map((r) => r.code);
const run = (manifests, over = {}) => resolvePacks({ host: HOST_0_50, installed: manifests.map((m) => installedOf(m)), lock: lockOf(manifests), ...over });

// ---- manifest: valid
const feed = parsePackManifest(FEED_MANIFEST_YAML);
check("feed manifest parses", feed.ok, JSON.stringify(feed.errors));
check("feed fields", feed.manifest?.id === "acme-feed" && feed.manifest.contributions.length === 3 && feed.manifest.contributions[2].needs[0] === "acme-charts");
check("feed config kept", feed.manifest?.config?.scope === "project" && feed.manifest.config.fields.token.secret === true);
check("manifest json text parses", parsePackManifest(JSON.stringify(manifest())).ok);

// ---- manifest: invalid
const bad = (over, code, label) => {
  const base = { schema: "dodd.pack/1", id: "p", version: "1.0.0", packApi: 1, host: { core: ">=0.50.0" } };
  const r = parsePackManifest({ ...base, ...over });
  check(`manifest rejects ${label}`, !r.ok && codes(r).includes(code), JSON.stringify(r.errors));
};
bad({ schema: "dodd.pack/2" }, "unsupported-schema", "an unknown schema");
bad({ id: "Bad Id" }, "invalid", "a bad id");
bad({ version: "1.0" }, "invalid", "a bad version");
bad({ packApi: 0 }, "invalid", "pack API 0");
bad({ host: { core: "^1.0" } }, "invalid-range", "a caret range");
bad({ host: undefined }, "missing", "a missing host range");
bad({ platforms: ["amiga"] }, "invalid", "an unknown platform");
bad({ contributions: [{ id: "a", type: "job" }, { id: "a", type: "page" }] }, "duplicate", "duplicate contribution ids");
bad({ contributions: [{ id: "a", type: "widget" }] }, "invalid", "an unknown contribution type");
bad({ contributions: [{ id: "a", type: "job", entry: "../escape.js" }] }, "unsafe-path", "an entry that leaves the pack");
check("manifest accepts a files folder written with a trailing slash", parsePackManifest({ schema: "dodd.pack/1", id: "p", version: "1.0.0", packApi: 1, host: { core: ">=0.50.0" }, contributions: [{ id: "a", type: "job", files: ["service/"] }] }).ok);
bad({ contributions: [{ id: "a", type: "job", entry: "C:/x.js" }] }, "unsafe-path", "a drive entry");
bad({ contributions: [{ id: "a", type: "job", needs: ["ghost"] }] }, "unknown-dependency", "needs outside optional dependencies");
bad({ dependencies: { required: { p: ">=1.0.0" } } }, "self-dependency", "a self dependency");
bad({ dependencies: { required: { q: ">=1.0.0" }, optional: { q: ">=1.0.0" } } }, "duplicate", "required and optional together");
bad({ dependencies: { required: { q: "banana" } } }, "invalid-range", "a bad dependency range");
bad({ dependencies: { required: { __proto__x: ">=1.0.0" } } }, "invalid", "a malformed dependency id");
bad({ config: { scope: "machine", fields: {} } }, "invalid", "a machine config scope");
bad({ config: { scope: "project", fields: { t: { type: "string", secret: true, default: "x" } } } }, "secret-default", "a secret with a default");
bad({ config: { scope: "project", fields: { n: { type: "number", default: "7" } } } }, "invalid", "a default of the wrong type");
bad({ artifact: { algorithm: "md5", digest: "x", bytes: 1 } }, "invalid", "a bad artifact");
bad({ issues: { destination: "http://example.invalid/x" } }, "invalid", "a non-https issue destination");
bad({ surprise: 1 }, "unknown-key", "an unknown key");
{
  // What stands in a file is not repeated: a name ends at a colon, and a schema is not quoted.
  const base = { schema: "dodd.pack/1", id: "p", version: "1.0.0", packApi: 1, host: { core: ">=0.50.0" } };
  const said = (input) => parsePackManifest(input).errors.map((e) => `${e.path}: ${e.message}`).join("; ");
  const cases = [
    ["a missing space in a contribution", 'schema: dodd.pack/1\nid: p\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=0.50.0" }\ncontributions:\n  - { token:made-up-value }\n', "$.contributions[0].token: unknown key 'token' (a space may be missing after the colon)"],
    ["a missing space at the top", { ...base, "token:made-up-value": null }, "$.token: unknown key 'token' (a space may be missing after the colon)"],
    ["a name with other signs", { ...base, "made-up-value!": 1 }, "$: unknown key, and its name can't be shown"],
    ["a plain unknown name", { ...base, surprise: 1 }, "$.surprise: unknown key 'surprise'"],
    ["a wrong schema", { ...base, schema: "made-up-value" }, "$.schema: schema must be 'dodd.pack/1'"],
  ];
  for (const [label, input, expected] of cases) check(`manifest error of ${label}`, said(input).includes(expected) && !said(input).includes("made-up-value"), said(input));
  const lock = parsePacksLock({ schema: "made-up-value", packs: {} }).errors[0];
  check("lock error of a wrong schema", lock.code === "unsupported-schema" && !lock.message.includes("made-up-value"), lock.message);
}
check("manifest allows x- extensions", parsePackManifest({ schema: "dodd.pack/1", id: "p", version: "1.0.0", packApi: 1, host: { core: ">=0.50.0" }, "x-note": 1 }).ok);
check("manifest garbage text", !parsePackManifest("a: [unclosed").ok && codes(parsePackManifest("a: [unclosed")).includes("unparseable"));
check("manifest non-mapping", codes(parsePackManifest("- 1")).includes("invalid"));
check("manifest duplicate yaml key", codes(parsePackManifest("id: a\nid: b\n")).includes("unparseable"));
{
  // Its own process: Node prints a YAML warning on stderr, with the manifest's line in it.
  const hostile = `${FEED_MANIFEST_YAML}\nx-note: !unknown "\u001b[2Khidden"\nx-map: { ? [a, "\u001b[2Khidden"] : 1 }\n`;
  const code = `import(${JSON.stringify(new URL("./pack-host.mjs", import.meta.url).href)}).then((m) => console.log(m.parsePackManifest(process.env.MANIFEST).ok))`;
  const r = spawnSync(process.execPath, ["-e", code], { env: { ...process.env, NODE_OPTIONS: "", MANIFEST: hostile }, encoding: "utf8", windowsHide: true });
  check("manifest with an unknown tag parses and prints nothing of itself", r.stdout.trim() === "true" && r.stderr === "", JSON.stringify([r.stdout, r.stderr]));
}
check("manifest oversize", codes(parsePackManifest("x".repeat(1024 * 1024 + 1))).includes("too-large"));

// ---- lock
const m1 = manifest({ id: "acme-base" });
const lock1 = lockOf([m1, manifest({ id: "acme-extra", version: "2.0.0" })]);
const text = stringifyPacksLock(lock1);
const back = parsePacksLock(text);
check("lock round-trips", back.ok && back.lock.packs.size === 2 && stringifyPacksLock(back.lock) === text, JSON.stringify(back.errors));
check("lock output sorted and newline-terminated", text.indexOf("acme-base") < text.indexOf("acme-extra") && text.endsWith("}\n"));
const lockBad = (obj, code, label) => {
  const r = parsePacksLock(obj);
  check(`lock rejects ${label}`, !r.ok && codes(r).includes(code), JSON.stringify(r.errors));
};
const entry = { version: "1.0.0", source: "synthetic", artifact: artifactIdentityOf(bytesOf("a", "1.0.0")) };
lockBad({ schema: "dodd.packs.lock/3", packs: {} }, "unsupported-schema", "an unknown schema");
lockBad({ schema: "dodd.packs.lock/1" }, "missing", "no packs");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, path: "C:/Users/x/pack" } } }, "unknown-key", "a machine path key");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, source: "C:/Users/x/pack" } } }, "invalid", "a path as source");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, source: "https://x.invalid/a" } } }, "invalid", "a URL as source");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, token: "secret" } } }, "unknown-key", "a credential key");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, "x-local-path": "/machine/pack" } } }, "unknown-key", "untracked extension data on a tracked entry");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { version: "1.0.0", source: "synthetic" } } }, "missing", "a missing artifact");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, artifact: { ...entry.artifact, digest: "ABC" } } } }, "invalid", "a short digest");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, enabled: "yes" } } }, "invalid", "a non-boolean enabled");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: "feed" } } }, "invalid", "modules that is not a list");
lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: ["C:/x/feed"] } } }, "invalid", "a path as a module name");
const mixedCase = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: ["Bar", "My.Module_2", "with space"] } } });
check("lock accepts module names the module schema allows (case, dots, spaces)", mixedCase.ok, JSON.stringify(mixedCase.errors));
const badModule = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: ["a/b"] } } });
check("lock rejects a module name with a separator, and the error states the rule", !badModule.ok && /1 to 128 characters, no slash/.test(JSON.stringify(badModule.errors)), JSON.stringify(badModule.errors));
// Module names follow what a module manifest allows: not a path, not a control character, not . or ..
const okNames = [".hidden", "-x", "éclair", "日本", "Bar", "with space", "x".repeat(128)];
const openNamesLock = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: okNames } } });
check("lock accepts leading dots, hyphens and non-ASCII module names", openNamesLock.ok, JSON.stringify(openNamesLock.errors));
const badNames = [["a colon", "a:b"], ["a backslash", "a" + String.fromCharCode(92) + "b"], ["a control character", "a" + String.fromCharCode(1) + "b"], ["a newline", "a" + String.fromCharCode(10) + "b"], ["..", ".."], [".", "."], ["only spaces", "   "], ["129 characters", "x".repeat(129)], ["empty", ""]];
for (const [label, bad] of badNames) {
  const r = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: [bad] } } });
  check(`lock rejects a module name with ${label}`, !r.ok && /1 to 128 characters/.test(JSON.stringify(r.errors)), JSON.stringify(r.errors));
}
const withModules = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, modules: ["zeta", "alpha"] } } });
const modulesText = withModules.ok ? stringifyPacksLock(withModules.lock) : "";
check("lock records module names, serialized sorted and round-tripped",
  withModules.ok && modulesText.indexOf('"alpha"') > 0 && modulesText.indexOf('"alpha"') < modulesText.indexOf('"zeta"') && parsePacksLock(modulesText).lock.packs.get("a").modules.join() === "alpha,zeta", JSON.stringify(withModules.errors));
lockBad({ schema: "dodd.packs.lock/1", packs: { "Bad Id": entry } }, "invalid", "a bad pack id");
check("lock invalid json", codes(parsePacksLock("{nope")).includes("unparseable"));
check("lock duplicate json key is last-wins but typed", parsePacksLock('{"schema":"dodd.packs.lock/1","packs":{}}').ok);

// ---- lock /2 (E1): L1-L5 of the E+F contract, section 6
const COMMIT_A = "a".repeat(40);
const rel = { version: "1.0.0", source: "dodd-zone", repo: "dodd-pack-acme", commit: COMMIT_A, origin: "release", modules: ["zeta", "alpha"], artifact: entry.artifact };
const adopted = { version: "0.1.0", source: "local", origin: "adopted", modules: [], artifact: entry.artifact, enabled: false };
const lockV2 = (packs) => ({ schema: "dodd.packs.lock/2", packs });
check("trusted sources are code: only dodd-zone, frozen", Object.keys(TRUSTED_SOURCES).join() === "dodd-zone" && Object.isFrozen(TRUSTED_SOURCES) && Object.isFrozen(TRUSTED_SOURCES["dodd-zone"]) && TRUSTED_SOURCES["dodd-zone"].owner === "Dodd-Zone" && LOCAL_SOURCE === "local");
check("the reader knows /1 and /2; the writer writes /2", PACKS_LOCK_SCHEMAS.join() === "dodd.packs.lock/1,dodd.packs.lock/2" && PACKS_LOCK_SCHEMA === "dodd.packs.lock/2");
const both = parsePacksLock(lockV2({ acme: rel, mine: adopted }));
check("/2 lock with a release and an adopted entry parses", both.ok && both.lock.schema === "dodd.packs.lock/2" && both.lock.packs.get("acme").origin === "release" && both.lock.packs.get("acme").repo === "dodd-pack-acme" && both.lock.packs.get("mine").modules.length === 0 && both.lock.packs.get("mine").enabled === false, JSON.stringify(both.errors));
const v2Text = both.ok ? stringifyPacksLock(both.lock) : "";
const expected = `{
  "schema": "dodd.packs.lock/2",
  "packs": {
    "acme": {
      "version": "1.0.0",
      "source": "dodd-zone",
      "repo": "dodd-pack-acme",
      "commit": "${COMMIT_A}",
      "origin": "release",
      "modules": [
        "alpha",
        "zeta"
      ],
      "artifact": {
        "algorithm": "sha256",
        "digest": "${entry.artifact.digest}",
        "bytes": ${entry.artifact.bytes}
      }
    },
    "mine": {
      "version": "0.1.0",
      "source": "local",
      "origin": "adopted",
      "modules": [],
      "artifact": {
        "algorithm": "sha256",
        "digest": "${entry.artifact.digest}",
        "bytes": ${entry.artifact.bytes}
      },
      "enabled": false
    }
  }
}
`;
check("/2 serializes with sorted ids, fixed key order, sorted modules, an empty modules list and one newline", v2Text === expected, v2Text);
check("/2 round-trips byte for byte", stringifyPacksLock(parsePacksLock(v2Text).lock) === v2Text);
check("a lock object without a schema is written as /2", stringifyPacksLock({ packs: both.lock.packs }) === v2Text);
check("an adopted entry may record the commit of its checkout", parsePacksLock(lockV2({ mine: { ...adopted, commit: COMMIT_A } })).ok);
// L1: an unknown schema, including a later one, is invalid (checked above with /3); so is a missing one.
lockBad({ packs: {} }, "unsupported-schema", "a lock without a schema (L1)");
// L2: strict keys in /2 too, with no x- extensions.
lockBad(lockV2({ a: { ...rel, path: "C:/Users/x/pack" } }), "unknown-key", "an unknown key in /2 (L2)");
lockBad(lockV2({ a: { ...rel, "x-note": "n" } }), "unknown-key", "an x- extension in /2 (L2)");
lockBad(lockV2({ a: { ...rel, tag: "v1.0.0" } }), "unknown-key", "a stored tag (L2)");
// L3: repo is a bare repository name.
for (const [label, repo] of [["an owner/repo pair", "dodd-zone/dodd-pack-acme"], ["a relative path", "../acme"], ["a Windows path", "C:\\x\\acme"], ["a URL", "https://github.com/dodd-zone/acme"], ["a .git ending", "acme.git"], ["an upper-case .GIT ending", "acme.GIT"], ["a leading dot", ".acme"], ["an empty name", ""]]) {
  lockBad(lockV2({ a: { ...rel, repo } }), "invalid", `a repo that is ${label} (L3)`);
}
check("a repo name with dots, digits and upper case is fine (L3)", parsePacksLock(lockV2({ a: { ...rel, repo: "Dodd.Pack_2-x" } })).ok);
// L4: origin and source must agree; release needs repo and commit; adopted has no repo.
lockBad(lockV2({ a: { ...rel, source: "local" } }), "invalid", "a release with source local (L4)");
lockBad(lockV2({ a: { ...adopted, source: "dodd-zone" } }), "invalid", "an adopted entry with a trusted source (L4)");
lockBad(lockV2({ a: { ...rel, source: "fork-org" } }), "untrusted-source", "a release from a source outside the table (L4)");
lockBad(lockV2({ a: { ...adopted, repo: "dodd-pack-acme" } }), "invalid", "an adopted entry with a repo (L4)");
lockBad(lockV2({ a: { ...rel, origin: "unknown" } }), "invalid", "origin unknown written as /2 (L4)");
lockBad(lockV2({ a: { ...rel, origin: undefined } }), "invalid", "a /2 entry without origin (L4)");
lockBad(lockV2({ a: { ...rel, repo: undefined } }), "missing", "a release without repo (L4)");
lockBad(lockV2({ a: { ...rel, commit: undefined } }), "missing", "a release without commit (L4)");
lockBad(lockV2({ a: { ...rel, commit: "ABC" } }), "invalid", "a short or upper-case commit (L4)");
lockBad(lockV2({ a: { ...rel, modules: undefined } }), "missing", "a /2 entry without modules (L4)");
const testSources = Object.freeze({ "test-org": Object.freeze({ kind: "github", host: "github.com", owner: "test-org" }) });
const fromTest = parsePacksLock(lockV2({ a: { ...rel, source: "test-org" } }), { sources: testSources });
check("a test passes its own source table", fromTest.ok && !parsePacksLock(lockV2({ a: rel }), { sources: testSources }).ok, JSON.stringify(fromTest.errors));
// Mutation gaps (council round 1): /1 keys stay /1; the commit and repo rules at their edges.
for (const k of ["origin", "repo", "commit"]) lockBad({ schema: "dodd.packs.lock/1", packs: { a: { ...entry, [k]: rel[k] } } }, "unknown-key", `a /1 entry with ${k}`);
for (const [label, commit] of [["upper case", "A".repeat(40)], ["41 characters", "a".repeat(41)], ["7 characters", "a".repeat(7)], ["39 characters", "a".repeat(39)]]) {
  lockBad(lockV2({ a: { ...rel, commit } }), "invalid", `a release commit of ${label}`);
}
lockBad(lockV2({ a: { ...adopted, commit: "zz" } }), "invalid", "an adopted entry with a malformed commit");
check("a 100-character repo name is fine", parsePacksLock(lockV2({ a: { ...rel, repo: "r".repeat(100) } })).ok);
lockBad(lockV2({ a: { ...rel, repo: "r".repeat(101) } }), "invalid", "a 101-character repo name");
// Repeated JSON keys: JSON.parse keeps the last one, so a /2 lock could hide a second pin or schema.
const relJson = JSON.stringify(rel);
const dupCases = [
  ["a repeated pack id", `{"schema":"dodd.packs.lock/2","packs":{"a":${relJson},"a":${relJson}}}`, "$.packs.a"],
  ["a repeated key inside an entry", `{"schema":"dodd.packs.lock/2","packs":{"a":${relJson.slice(0, -1)},"version":"9.9.9"}}}`, "$.packs.a.version"],
  ["a second schema (/2 then /1)", `{"schema":"dodd.packs.lock/2","schema":"dodd.packs.lock/1","packs":{}}`, "$.schema"],
  ["a second schema (/1 then /2)", `{"schema":"dodd.packs.lock/1","schema":"dodd.packs.lock/2","packs":{}}`, "$.schema"],
];
for (const [label, text, where] of dupCases) {
  const r = parsePacksLock(text);
  check(`lock rejects ${label}`, !r.ok && r.errors.some((e) => e.code === "duplicate" && e.path === where), JSON.stringify(r.errors));
}
check("a repeated key inside a /1 entry reads as before", parsePacksLock(`{"schema":"dodd.packs.lock/1","packs":{"a":${JSON.stringify(entry).slice(0, -1)},"version":"1.0.0"}}}`).ok);
const quoted = parsePacksLock(stringifyPacksLock({ packs: new Map([["a", { ...rel, modules: ['say "hi"', '"', 'x","y', 'a{b'] }]]) }));
check("escaped quotes and braces in names do not confuse the repeated-key check", quoted.ok && quoted.lock.packs.get("a").modules.length === 4, JSON.stringify(quoted.errors));
// L5: a /1 lock reads as before; the writer will not carry its entries unverified.
const old = parsePacksLock({ schema: "dodd.packs.lock/1", packs: { a: entry } });
check("a /1 entry reads as origin unknown, with no repo or commit (L5)", old.ok && old.lock.schema === "dodd.packs.lock/1" && old.lock.packs.get("a").origin === "unknown" && !("repo" in old.lock.packs.get("a")) && !("commit" in old.lock.packs.get("a")));
let carried = null;
try {
  stringifyPacksLock({ schema: "dodd.packs.lock/2", packs: old.lock.packs });
} catch (e) {
  carried = e.message;
}
check("writing a /1 entry as /2 throws until it is verified or adopted (L5)", carried !== null && /origin must be 'release' or 'adopted'/.test(carried), String(carried));
let bad2 = null;
try {
  stringifyPacksLock({ schema: "dodd.packs.lock/2", packs: new Map([["a", { ...rel, source: "local" }]]) });
} catch (e) {
  bad2 = e.message;
}
check("the writer refuses any /2 entry that would not read back", bad2 !== null && /needs a trusted source/.test(bad2), String(bad2));
// A /1 write never drops /2 data silently, and never emits a /1 that would not read back.
const throwsV1 = (e) => {
  try {
    stringifyPacksLock({ schema: "dodd.packs.lock/1", packs: new Map([["a", e]]) });
    return null;
  } catch (err) {
    return err.message;
  }
};
for (const [label, e, re] of [
  ["a repo", { ...entry, repo: "dodd-pack-acme" }, /would be lost/],
  ["a commit", { ...entry, commit: COMMIT_A }, /would be lost/],
  ["origin release", { ...entry, origin: "release" }, /would be lost/],
  ["origin adopted", { ...entry, origin: "adopted" }, /would be lost/],
  ["no artifact", { version: "1.0.0", source: "synthetic" }, /invalid dodd\.packs\.lock\/1 lock.*artifact/],
]) {
  const m = throwsV1(e);
  check(`a /1 write refuses an entry with ${label}`, m !== null && re.test(m), String(m));
}
check("a /1 entry read back (origin unknown) still writes as /1", throwsV1({ ...entry, origin: "unknown" }) === null);

// ---- files
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-pack-host-"));
try {
  const lf = path.join(dir, "dodd.packs.lock.json");
  const missing = readPacksLockFile(lf);
  check("absent lock is a valid empty lock", missing.ok && missing.missing === true && missing.lock.packs.size === 0);
  fs.writeFileSync(lf, text);
  check("lock file reads", readPacksLockFile(lf).ok);
  fs.writeFileSync(lf, "{broken");
  check("broken lock file is an error, not a throw", !readPacksLockFile(lf).ok);
  const mf = path.join(dir, "dodd.pack.yaml");
  check("absent manifest file", codes(readPackManifestFile(mf)).includes("missing-file"));
  fs.writeFileSync(mf, FEED_MANIFEST_YAML);
  check("manifest file reads", readPackManifestFile(mf).ok);
  fs.writeFileSync(mf, "x".repeat(1024 * 1024 + 1));
  check("oversize manifest file refused", codes(readPackManifestFile(mf)).includes("too-large"));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---- artifact identity
const bytes = bytesOf("acme-base", "1.0.0");
const ident = artifactIdentityOf(bytes);
check("identity has sha256 and size", ident.algorithm === "sha256" && /^[0-9a-f]{64}$/.test(ident.digest) && ident.bytes === bytes.length);
check("verify accepts the pinned bytes", verifyArtifact(bytes, ident).ok);
check("verify rejects changed bytes", verifyArtifact(Buffer.from("tampered"), ident).code === "size-mismatch");
const flipped = Buffer.from(bytes);
flipped[0] ^= 1;
check("verify rejects same-size changed bytes", verifyArtifact(flipped, ident).code === "digest-mismatch");

// ---- host compatibility
const c = (core, over) => checkHostCompatibility(manifest(over), { ...HOST_0_50, coreVersion: core });
check("core inside the tested range", c("0.50.0").compatible);
check("a core update inside the range needs no re-release", c("0.51.3").compatible && c("0.99.0").compatible);
check("core below the range", c("0.49.9").reasons[0]?.code === "core-out-of-range");
check("core above the range", c("1.0.0").reasons[0]?.code === "core-out-of-range");
check("unsupported pack API", checkHostCompatibility(manifest({ packApi: 2 }), HOST_0_50).reasons[0]?.code === "pack-api-unsupported");
check("platform listed vs not", checkHostCompatibility(manifest({ platforms: ["win32"] }), HOST_0_50).reasons[0]?.code === "platform-unsupported" && checkHostCompatibility(manifest({ platforms: ["win32"] }), { ...HOST_0_50, platform: "win32" }).compatible);
check("missing host capability", checkHostCompatibility(manifest({ requires: { capabilities: ["pack.grant"] } }), HOST_0_50).reasons[0]?.code === "capability-missing");
check("a missing host inventory does not satisfy required capabilities", checkHostCompatibility(manifest({ requires: { capabilities: ["pack.grant"] } }), { coreVersion: "0.50.0" }).reasons.some((reason) => reason.code === "capability-missing"));
check("a missing host platform does not match a constrained pack", checkHostCompatibility(manifest({ platforms: ["win32"] }), { coreVersion: "0.50.0" }).reasons.some((reason) => reason.code === "platform-unsupported"));
check("an unknown host version cannot satisfy its tested range", c("unknown").reasons.some((reason) => reason.code === "core-version-unknown"));

// ---- resolution: the clean case and ordering
const A = manifest({ id: "a" });
const B = manifest({ id: "b", dependencies: { required: { a: ">=1.0.0 <2.0.0" } } });
const C = manifest({ id: "c", dependencies: { required: { b: ">=1.0.0" }, optional: { a: ">=1.0.0" } } });
const clean = run([C, B, A]);
check("dependencies before dependents", clean.order.join() === "a,b,c", clean.order.join());
check("clean set is active", ["a", "b", "c"].every((i) => state(clean, i) === "active"));
check("order is deterministic across input order", run([A, B, C]).order.join() === "a,b,c");

// ---- required dependency gaps
const noA = run([B]);
check("missing required dependency is broken", state(noA, "b") === "broken" && reasonCodes(noA, "b").includes("missing-required-dependency"));
check("its contributions are all disabled", [...noA.packs.get("b").contributions.values()].every((x) => x.state === "disabled"));
const oldA = manifest({ id: "a", version: "0.9.0" });
const wrongVer = run([oldA, B]);
check("required dependency out of range", reasonCodes(wrongVer, "b").includes("dependency-version"));
const cascade = run([manifest({ id: "a", host: { core: ">=2.0.0" } }), B, C]);
check("an incompatible dependency stops its dependents", state(cascade, "a") === "incompatible" && state(cascade, "b") === "broken" && reasonCodes(cascade, "b").includes("dependency-unavailable") && state(cascade, "c") === "broken");

// ---- cycles
const X = manifest({ id: "x", dependencies: { required: { y: ">=1.0.0" } } });
const Y = manifest({ id: "y", dependencies: { required: { x: ">=1.0.0" } } });
const Z = manifest({ id: "z", dependencies: { required: { x: ">=1.0.0" } } });
const cyc = run([X, Y, Z, A]);
check("required cycle breaks both members", state(cyc, "x") === "broken" && state(cyc, "y") === "broken" && reasonCodes(cyc, "x").includes("dependency-cycle"));
check("a pack outside the cycle is unaffected", state(cyc, "a") === "active");
check("a dependent of the cycle is broken, not marked cyclic", state(cyc, "z") === "broken" && reasonCodes(cyc, "z").includes("dependency-unavailable") && !reasonCodes(cyc, "z").includes("dependency-cycle"));
check("every pack appears once in the order", cyc.order.length === 4 && new Set(cyc.order).size === 4);
const selfish = run([manifest({ id: "s", dependencies: { required: { t: ">=1.0.0" } } }), manifest({ id: "t", dependencies: { required: { s: ">=1.0.0" } } })]);
check("two-pack cycle terminates", state(selfish, "s") === "broken");

// ---- optional dependencies
const feedM = feed.manifest;
const withoutCharts = resolvePacks({ host: HOST_0_50, installed: [installedOf(feedM)], lock: lockOf([feedM]) });
check("missing optional dependency keeps the pack active", state(withoutCharts, "acme-feed") === "active");
const fc = withoutCharts.packs.get("acme-feed").contributions;
check("only the dependent contribution is disabled", fc.get("charts-tab").state === "disabled" && fc.get("charts-tab").reason.code === "missing-optional-dependency" && fc.get("inbound").state === "active" && fc.get("reviews-page").state === "active");
const charts = manifest({ id: "acme-charts", version: "1.4.0" });
const withCharts = resolvePacks({ host: HOST_0_50, installed: [installedOf(feedM), installedOf(charts)], lock: lockOf([feedM, charts]) });
check("optional dependency present enables the contribution and orders first", withCharts.packs.get("acme-feed").contributions.get("charts-tab").state === "active" && withCharts.order.join() === "acme-charts,acme-feed");
const oldCharts = manifest({ id: "acme-charts", version: "0.9.0" });
const oldRes = resolvePacks({ host: HOST_0_50, installed: [installedOf(feedM), installedOf(oldCharts)], lock: lockOf([feedM, oldCharts]) });
check("optional dependency out of range disables its contribution", oldRes.packs.get("acme-feed").contributions.get("charts-tab").reason.code === "optional-dependency-version");
const brokenCharts = manifest({ id: "acme-charts", version: "1.4.0", dependencies: { required: { ghost: ">=1.0.0" } } });
const brkRes = resolvePacks({ host: HOST_0_50, installed: [installedOf(feedM), installedOf(brokenCharts)], lock: lockOf([feedM, brokenCharts]) });
check("an optional dependency that is itself broken", state(brkRes, "acme-charts") === "broken" && state(brkRes, "acme-feed") === "active" && brkRes.packs.get("acme-feed").contributions.get("charts-tab").reason.code === "optional-dependency-unavailable");
// An optional edge that would close a cycle is dropped, never a failure.
const P = manifest({ id: "p", dependencies: { required: { q: ">=1.0.0" } } });
const Q = manifest({ id: "q", dependencies: { optional: { p: ">=1.0.0" } }, contributions: [{ id: "uses-p", type: "job", needs: ["p"] }] });
const optCyc = run([P, Q]);
check("optional cycle: both stay active, ordering holds", state(optCyc, "p") === "active" && state(optCyc, "q") === "active" && optCyc.order.join() === "q,p");
check("optional cycle disables only the dependent contribution", optCyc.packs.get("q").contributions.get("uses-p").reason.code === "optional-dependency-cycle");

// ---- lock and artifact identity in resolution
const okLock = run([A]);
check("matching lock and bytes are active", state(okLock, "a") === "active");
const unlocked = resolvePacks({ host: HOST_0_50, installed: [installedOf(A)], lock: lockOf([]) });
check("a pack missing from the lock is broken", reasonCodes(unlocked, "a").includes("not-locked"));
const verMismatch = resolvePacks({ host: HOST_0_50, installed: [installedOf(manifest({ id: "a", version: "1.1.0" }))], lock: lockOf([A]) });
check("lock version mismatch", reasonCodes(verMismatch, "a").includes("lock-version-mismatch"));
const tampered = resolvePacks({ host: HOST_0_50, installed: [{ manifest: A, artifact: artifactIdentityOf(Buffer.from("tampered")) }], lock: lockOf([A]) });
check("artifact mismatch against the lock", reasonCodes(tampered, "a").includes("artifact-mismatch") && state(tampered, "a") === "broken");
const unverified = resolvePacks({ host: HOST_0_50, installed: [{ manifest: A }], lock: lockOf([A]) });
check("an unverified artifact is not trusted", reasonCodes(unverified, "a").includes("artifact-unverified"));
const noLock = resolvePacks({ host: HOST_0_50, installed: [{ manifest: A }], lock: null });
check("no lock at all resolves on host facts alone", state(noLock, "a") === "active");
const manifestPin = manifest({ id: "a", artifact: artifactIdentityOf(Buffer.from("other")) });
check("manifest artifact must agree with the lock", reasonCodes(resolvePacks({ host: HOST_0_50, installed: [installedOf(manifestPin)], lock: lockOf([A]) }), "a").includes("artifact-mismatch"));
const dup = resolvePacks({ host: HOST_0_50, installed: [installedOf(A), installedOf(A)], lock: lockOf([A]) });
check("a pack installed twice is broken", reasonCodes(dup, "a").includes("duplicate-pack"));

// ---- disabled keeps data
const off = resolvePacks({ host: HOST_0_50, installed: [installedOf(A, { enabled: false })], lock: lockOf([A]) });
check("disabled is its own state", state(off, "a") === "disabled" && reasonCodes(off, "a")[0] === "disabled");
const plan = planDisable(run([A]), "a");
check("disable stops contributions and lists what is preserved", plan.ok && plan.stops.length === 1 && ["configuration", "state", "archives", "work-links", "history"].every((k) => plan.preserved.includes(k)));
check("disable plan for an unknown pack", planDisable(run([A]), "nope").code === "unknown-pack");
const offDep = resolvePacks({ host: HOST_0_50, installed: [installedOf(A, { enabled: false }), installedOf(B)], lock: lockOf([A, B]) });
check("disabling a required dependency stops dependents but not their records", state(offDep, "b") === "broken" && reasonCodes(offDep, "b").includes("dependency-unavailable"));
const lockDisabled = lockOf([A], { enabled: { a: false } });
check("lock enabled flag is read", lockDisabled.packs.get("a").enabled === false && parsePacksLock(stringifyPacksLock(lockDisabled)).lock.packs.get("a").enabled === false);
const offByLock = resolvePacks({ host: HOST_0_50, installed: [{ manifest: A, artifact: lockDisabled.packs.get("a").artifact }], lock: lockDisabled });
check("locked disabled state stops all contributions by default", state(offByLock, "a") === "disabled" && [...offByLock.packs.get("a").contributions.values()].every((value) => value.state === "disabled"));
const override = resolvePacks({ host: HOST_0_50, installed: [installedOf(A, { enabled: true })], lock: lockDisabled });
check("an explicit local override can enable a locked pack", state(override, "a") === "active");

// ---- incompatible is distinct from broken and disabled
const inc = run([manifest({ id: "a", host: { core: ">=2.0.0" } })]);
check("incompatible is its own state with a reason", state(inc, "a") === "incompatible" && reasonCodes(inc, "a")[0] === "core-out-of-range");
check("incompatible pack contributions are disabled with the pack state", [...inc.packs.get("a").contributions.values()].every((x) => x.state === "disabled" && x.reason.code === "pack-incompatible"));

// ---- safe fallback staged for the update flow
const v1 = manifest({ id: "a", version: "1.0.0" });
const v2 = manifest({ id: "a", version: "2.0.0", host: { core: ">=0.60.0 <1.0.0" } });
const v3 = manifest({ id: "a", version: "1.5.0" });
let pick = chooseVersion({ host: HOST_0_50, available: [v1, v2, v3], lockedVersion: "1.0.0" });
check("picks the highest compatible release", pick.chosen.version === "1.5.0" && !pick.fallback);
pick = chooseVersion({ host: HOST_0_50, available: [v1, v2], lockedVersion: "1.0.0" });
check("the incompatible newer release is skipped for the compatible one", pick.chosen.version === "1.0.0" && !pick.fallback);
pick = chooseVersion({ host: { ...HOST_0_50, coreVersion: "1.2.0" }, available: [manifest({ id: "a", version: "1.0.0", host: { core: ">=0.50.0 <2.0.0" } }), v2], lockedVersion: "1.0.0" });
check("a core update keeps a pack whose range still covers it", pick.chosen.version === "1.0.0");
pick = chooseVersion({ host: { ...HOST_0_50, coreVersion: "2.0.0" }, available: [v1, v2], lockedVersion: "1.0.0" });
check("nothing compatible and the locked release cannot run: nothing chosen, reasons given", pick.chosen === null && pick.locked?.version === "1.0.0" && pick.reasons[0].code === "core-out-of-range");
const lockedOk = manifest({ id: "a", version: "1.0.0", host: { core: ">=0.50.0 <1.0.0" } });
pick = chooseVersion({ host: HOST_0_50, available: [lockedOk, manifest({ id: "a", version: "3.0.0", packApi: 2 })], lockedVersion: "1.0.0" });
check("a newer release on an unsupported API leaves the locked one running", pick.chosen.version === "1.0.0" && pick.fallback === false);
pick = chooseVersion({ host: HOST_0_50, available: [], lockedVersion: "1.0.0" });
check("no releases at all", pick.chosen === null && pick.reasons[0].code === "no-release");

console.log(`pack-host selftest: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
