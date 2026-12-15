// Selftest for the Inbound contract: node packages/core-lib/src/inbound-contract.selftest.mjs
// Pure: synthetic fixtures only, no workspace, no network.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HOST_STATE_FILES, checkOutwardTarget, inboundDecision, inboundDecisionId, inboundItemId, inboundLink,
  isHostStatePath, isSafeCachePath, parseInboundDecisionId, parseInboundItemId, parseInboundLink,
} from "./inbound-contract.mjs";
import { detectInboundState, packCachePath, packStateFile } from "./inbound-state.mjs";
import { classifyStatePath } from "./state-layout.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const legacy = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "inbound", "legacy.json"), "utf8"));

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  else console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}
const throws = (fn) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

// ---- the contract is pure: client bundles import it, so it names no Node built-in and no other module
const contractSource = fs.readFileSync(path.join(here, "inbound-contract.mjs"), "utf8");
check("inbound-contract.mjs imports nothing (no node: built-in, no filesystem or layout module)", !/^\s*import\s/m.test(contractSource) && !/node:/.test(contractSource.replace(/\/\/.*$/gm, "")));

// ---- row identity is the archive key, so entries archived before the contract still match
for (const archiveKey of Object.keys(legacy.archive)) {
  const parsed = parseInboundItemId(archiveKey);
  check(`legacy archive key parses: ${archiveKey}`, !!parsed);
  check(`legacy archive key round-trips: ${archiveKey}`, parsed && inboundItemId(parsed.source, parsed.key) === archiveKey);
}
check("a key may contain ':' and '#'", parseInboundItemId("github:fixture/with:colon#9")?.key === "fixture/with:colon#9");
check("source ids cannot hold ':'", throws(() => inboundItemId("git:hub", "x")));
check("empty key is refused", throws(() => inboundItemId("github", "")));
check("control character in a key is refused", throws(() => inboundItemId("github", "a\nb")));
check("over-long key is refused", throws(() => inboundItemId("github", "k".repeat(501))));
check("a non-item string does not parse", parseInboundItemId("nocolon") === null && parseInboundItemId(":x") === null && parseInboundItemId(7) === null);

// ---- a decision request shares the row's identity; a routine row has none
const reviewRow = { source: "github", key: "fixture/project#17", type: "pr-review", decision: { kind: "review-request", label: "Review requested" } };
const routineRow = { source: "github", key: "fixture/project#18", type: "pr-mine" };
const decision = inboundDecision(reviewRow);
check("a decision row yields a decision", decision?.kind === "review-request" && decision.label === "Review requested");
check("the decision id carries the row's item id", decision?.itemId === "github:fixture/project#17" && decision.id === "inbound:github:fixture/project#17");
check("the decision id is stable across calls", inboundDecision({ ...reviewRow, age_iso: "2026-02-02T00:00:00Z" })?.id === decision.id);
check("inboundDecisionId matches", inboundDecisionId("github", "fixture/project#17") === decision.id);
check("a Review key points back at its row", JSON.stringify(parseInboundDecisionId(decision.id)) === JSON.stringify({ source: "github", key: "fixture/project#17" }));
check("an unrelated Review key is not an Inbound decision", parseInboundDecisionId("update:proj:1") === null && parseInboundDecisionId("lesson:x") === null);
check("a routine row has no decision (Inbound only)", inboundDecision(routineRow) === null);
for (const [name, bad] of [
  ["non-object decision", { ...reviewRow, decision: "yes" }],
  ["bad kind", { ...reviewRow, decision: { kind: "Review Request" } }],
  ["long label", { ...reviewRow, decision: { kind: "review-request", label: "x".repeat(81) } }],
  ["no key", { source: "github", decision: { kind: "review-request" } }],
  ["no source", { key: "k", decision: { kind: "review-request" } }],
]) check(`a malformed decision is ignored: ${name}`, inboundDecision(bad) === null);
check("a missing row is ignored", inboundDecision(null) === null && inboundDecision(undefined) === null);

// ---- cache ownership: a pack writes only inside the cache root; host state is never reachable from it
check("host state files are host-owned", HOST_STATE_FILES.every(isHostStatePath) && isHostStatePath("inbound\\archive.json") && isHostStatePath("./inbound/archive.json"));
check("a cache path is not host state", !isHostStatePath("cache/github.json"));
const cacheRoot = path.join(path.parse(process.cwd()).root, "workspace", ".dodd", "cache");
check("a relative cache path resolves inside the root", packCachePath(cacheRoot, "github/rows.json") === path.join(cacheRoot, "github", "rows.json"));
for (const bad of ["../inbound/archive.json", "a/../../x", "/etc/x", "\\x", "C:\\x", "a//b", "", ".."]) {
  check(`an escaping cache path is refused: ${JSON.stringify(bad)}`, !isSafeCachePath(bad) && packCachePath(cacheRoot, bad) === null);
}
check("a cache path never reaches the archive file", packCachePath(cacheRoot, "../inbound/archive.json") === null);

// ---- the contract follows the .dodd/ state map (state-layout.mjs)
check("the host archive is the layout's legacy inbound/ entry, owned by core", HOST_STATE_FILES.every((f) => {
  const c = classifyStatePath(f);
  return c.status === "legacy" && c.entry?.owner === "core" && c.entry?.path === "inbound/" && c.entry?.backup === "required";
}), JSON.stringify(classifyStatePath(HOST_STATE_FILES[0])));
check("a declared cache path is a rebuildable core cache in the layout", classifyStatePath("cache/github-inbound.json").entry?.path === "cache/" && classifyStatePath("cache/github-inbound.json").entry?.lifetime === "rebuildable", JSON.stringify(classifyStatePath("cache/github-inbound.json")));
check("new pack state goes to packs/<id>/", packStateFile("/ws/.dodd", "github", "rows.json")?.replaceAll("\\", "/") === "/ws/.dodd/packs/github/rows.json");
check("pack state refuses a bad id or an escaping path", packStateFile("/ws/.dodd", "Bad Id", "x") === null && packStateFile("/ws/.dodd", "github", "../inbound/archive.json") === null && packStateFile("/ws/.dodd", "github", "/abs") === null);
{
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-inbound-detect-"));
  const empty = detectInboundState(state, ["github-inbound.json"]);
  check("a fresh state folder has no Inbound state", !empty.archive && empty.caches.length === 0);
  fs.mkdirSync(path.join(state, "inbound"), { recursive: true });
  fs.mkdirSync(path.join(state, "cache"), { recursive: true });
  fs.writeFileSync(path.join(state, "inbound", "archive.json"), JSON.stringify(legacy.archive));
  fs.writeFileSync(path.join(state, "cache", "github-inbound.json"), "{}");
  const found = detectInboundState(state, ["github-inbound.json", "missing.json", "../inbound/archive.json"]);
  check("an existing install is detected by its archive and declared cache files, unsafe paths skipped", found.archive && found.caches.join() === "github-inbound.json", JSON.stringify(found));
  check("detection reads nothing and moves nothing", fs.readFileSync(path.join(state, "inbound", "archive.json"), "utf8") === JSON.stringify(legacy.archive));
  fs.rmSync(state, { recursive: true, force: true });
}

// ---- saved links
for (const l of legacy.links) {
  const got = parseInboundLink(l.href, legacy.tabs);
  check(`saved link: ${l.href}`, got.tab === l.tab && got.filter === l.filter, JSON.stringify(got));
}
check("a link built from a tab and filter round-trips", (() => {
  const link = inboundLink({ tab: "github", filter: "review + follow-up&next" });
  const got = parseInboundLink(link, legacy.tabs);
  return link.startsWith("/inbound?tab=github&filter=") && got.tab === "github" && got.filter === "review + follow-up&next";
})());
check("no tab or filter is the plain route", inboundLink() === "/inbound" && inboundLink({ tab: "github" }) === "/inbound?tab=github");

// ---- outward target recheck
const declared = { owner: "fixture-org", repo: "project", account: "fixture-user" };
const code = (current, d = declared) => {
  const r = checkOutwardTarget(d, current);
  return r.ok ? "ok" : r.code;
};
check("same account and repository passes", code({ ...declared }) === "ok");
check("logins compare case-insensitively", code({ owner: "Fixture-Org", repo: "PROJECT", account: "FIXTURE-USER" }) === "ok");
check("another account is refused", code({ ...declared, account: "someone-else" }) === "account-mismatch");
check("another repository is refused", code({ ...declared, repo: "other" }) === "repository-mismatch");
check("another owner is refused", code({ ...declared, owner: "other-org" }) === "repository-mismatch");
check("an unreadable account fails closed", code({ owner: "fixture-org", repo: "project" }) === "account-unknown");
check("an unreadable repository fails closed", code({ account: "fixture-user" }) === "repository-unknown");
check("nothing to compare fails closed", code(null) === "account-unknown" && code(undefined) === "account-unknown");
check("an action with no account is refused", code({ ...declared }, { owner: "fixture-org", repo: "project" }) === "account-unspecified");
check("an action with no repository is refused", code({ ...declared }, { account: "fixture-user" }) === "repository-unspecified");
check("a refusal says nothing was sent", !checkOutwardTarget(declared, { ...declared, account: "x" }).ok && /Nothing was sent/.test(checkOutwardTarget(declared, { ...declared, account: "x" }).message));

console.log(`inbound-contract selftest: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
