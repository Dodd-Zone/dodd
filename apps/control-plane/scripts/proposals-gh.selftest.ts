// Self-test for the gh account the issues of ideas are posted as (lib/proposals-gh.ts), with a stub gh.
// Run: pnpm --filter @dodd/control-plane selftest (or node --import tsx this file).
// The stub (DODD_GH_BIN) answers `gh auth token --user <name>` for one account only and
// logs every other call with the GH_TOKEN it ran with, so each case shows which account
// an issue would have been opened as, or that gh was never run.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetGhTokens } from "@dodd/core-lib/gh-accounts";
import { runProposalsGh } from "../lib/proposals-gh.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-proposals-gh-"));
const log = path.join(dir, "calls.jsonl");
const stub = path.join(dir, "fake-gh.mjs");
fs.writeFileSync(
  stub,
  [
    'import fs from "node:fs";',
    "const a = process.argv.slice(2);",
    'if (Object.keys(process.env).some((key) => /^(DODD|JARVIS)_MCP_BRIDGE_(TOKEN|HEADERS)$/i.test(key))) process.exit(2);',
    'if (a[0] === "auth" && a[1] === "token") { if (a[3] === "personal-p") { console.log("tok-personal"); process.exit(0); } console.error("no oauth token found for " + a[3]); process.exit(1); }',
    `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a, token: process.env.GH_TOKEN ?? null }) + "\\n");`,
    'if (a[0] === "issue" && a[1] === "create") { console.log("https://github.com/dodd-zone/dodd/issues/1"); process.exit(0); }',
    "process.exit(0);",
    "",
  ].join("\n"),
);

const calls = (): { args: string[]; token: string | null }[] =>
  fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
const ISSUE = ["issue", "create", "--repo", "dodd-zone/dodd", "--title", "t", "--body", "b"];
// The token lookup (core-lib) reads DODD_GH_BIN from process.env, so set it there too.
const prevBin = process.env.DODD_GH_BIN;
process.env.DODD_GH_BIN = stub;
const baseEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DODD_GH_BIN: stub };

let n = 0;
function check(name: string, fn: () => void): void {
  fs.rmSync(log, { force: true });
  resetGhTokens();
  fn();
  n++;
  console.log(`ok ${n}: ${name}`);
}

try {
  check("modules.dodd-improve.config.ghUser pins the account: the issue is opened with its token", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { "dodd-improve": { config: { ghUser: "personal-p" } } } }, env: baseEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls().map((c) => c.token), ["tok-personal"]);
  });

  check("no token for the pinned account: an error naming it and gh auth login, and gh is never run", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { "dodd-improve": { config: { ghUser: "nobody-x1" } } } }, env: baseEnv });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /'nobody-x1'/);
    assert.match(r.stderr, /gh auth login/);
    assert.match(r.stderr, /^Proposals runs as/);
    assert.match(r.stderr, /has no token for it/);
    assert.equal(calls().length, 0);
  });

  check("a leftover modules.exchange.config.ghUser or DODD_EXCHANGE_GH_USER pins nothing: gh runs as its active account", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { exchange: { config: { ghUser: "personal-p" } } } }, env: { ...baseEnv, DODD_EXCHANGE_GH_USER: "personal-p" } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls().map((c) => c.token), [null]);
  });

  check("its own key wins over a leftover exchange ghUser", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { "dodd-improve": { config: { ghUser: "nobody-x1" } }, exchange: { config: { ghUser: "personal-p" } } } }, env: baseEnv });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /nobody-x1/);
    assert.equal(calls().length, 0);
  });

  check("nothing pinned, DODD_GH_ACCOUNTS maps the owner to an account with no token: an error, no fallback to the active account", () => {
    const r = runProposalsGh(ISSUE, { config: {}, env: { ...baseEnv, DODD_GH_ACCOUNTS: "dodd-zone=nobody-x1" } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /'nobody-x1'/);
    assert.equal(calls().length, 0);
  });

  check("nothing pinned, DODD_GH_ACCOUNTS maps the owner to a signed-in account: its token", () => {
    const r = runProposalsGh(ISSUE, { config: {}, env: { ...baseEnv, DODD_GH_ACCOUNTS: "dodd-zone=personal-p" } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls().map((c) => c.token), ["tok-personal"]);
  });

  check("nothing names an account: gh runs as its active account (no token of ours)", () => {
    const r = runProposalsGh(ISSUE, { config: {}, env: baseEnv });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls().map((c) => c.token), [null]);
  });

  check("a pinned account overrides an ambient GH_TOKEN (which may be another account's)", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { "dodd-improve": { config: { ghUser: "personal-p" } } } }, env: { ...baseEnv, GH_TOKEN: "tok-ambient" } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(calls().map((c) => c.token), ["tok-personal"]);
  });

  check("the token never appears in an error", () => {
    const r = runProposalsGh(ISSUE, { config: { modules: { "dodd-improve": { config: { ghUser: "nobody-x1" } } } }, env: baseEnv });
    assert.doesNotMatch(r.stderr, /tok-/);
  });

  check("account lookup and proposal command exclude bridge credential keys", () => {
    const key = "JARVIS_MCP_BRIDGE_HEADERS";
    const previous = process.env[key];
    try {
      process.env[key] = "fixture";
      const r = runProposalsGh(ISSUE, {
        env: { ...baseEnv, DODD_GH_ACCOUNTS: "dodd-zone=personal-p", DODD_MCP_BRIDGE_TOKEN: "fixture" },
      });
      assert.equal(r.status, 0);
      assert.equal(calls().length, 1);
    } finally {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  });

  console.log(`proposals gh: ${n} checks passed`);
} finally {
  if (prevBin === undefined) delete process.env.DODD_GH_BIN;
  else process.env.DODD_GH_BIN = prevBin;
  fs.rmSync(dir, { recursive: true, force: true });
}
