// Selftest for the outward-action recheck: node packages/core-lib/src/outward-action.selftest.mjs
// A fake `gh` (a Node script named by DODD_GH_BIN) answers the account and repository lookups from a state
// file the test edits after "approval", and records every call and every fake write. No network, no real account.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetGhTokens } from "./gh-accounts.mjs";
import { ghActingTarget, runOutwardAction } from "./outward-action.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-outward-"));
const statePath = path.join(dir, "state.json");
const callsPath = path.join(dir, "calls.jsonl");
const writesPath = path.join(dir, "writes.jsonl");
const stub = path.join(dir, "fake-gh.mjs");
fs.writeFileSync(stub, `
import fs from "node:fs";
const state = JSON.parse(fs.readFileSync(${JSON.stringify(statePath)}, "utf8"));
const args = process.argv.slice(2);
const token = process.env.GH_TOKEN || "";
fs.appendFileSync(${JSON.stringify(callsPath)}, JSON.stringify({ args, token }) + "\\n");
const login = state.byToken[token] ?? state.active;
if (args[0] === "auth" && args[1] === "token") {
  const t = state.tokens[args[3]];
  if (t) { process.stdout.write(t); process.exit(0); }
  process.exit(1);
}
if (args[0] === "api" && args[1] === "user") {
  if (state.failUser) process.exit(1);
  process.stdout.write(login + "\\n"); process.exit(0);
}
if (args[0] === "api" && String(args[1]).startsWith("repos/")) {
  if (state.failRepo) process.exit(1);
  process.stdout.write(state.fullName + "\\n"); process.exit(0);
}
if (args[0] === "issue" && args[1] === "comment") {
  fs.appendFileSync(${JSON.stringify(writesPath)}, JSON.stringify({ repo: args[args.indexOf("--repo") + 1], login, token }) + "\\n");
  process.exit(0);
}
process.exit(2);
`);

const prevBin = process.env.DODD_GH_BIN;
const prevMap = process.env.DODD_GH_ACCOUNTS;
const prevToken = process.env.GH_TOKEN;
process.env.DODD_GH_BIN = stub;
process.env.FAKE_GH_STATE = statePath;
delete process.env.GH_TOKEN;

const lines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const setState = (over = {}) => {
  fs.writeFileSync(statePath, JSON.stringify({
    active: "approver", fullName: "Fixture-Org/project", failUser: false, failRepo: false,
    tokens: { mapped: "tok-mapped" }, byToken: { "tok-mapped": "mapped" }, ...over,
  }));
  fs.rmSync(callsPath, { force: true });
  fs.rmSync(writesPath, { force: true });
  delete process.env.DODD_GH_ACCOUNTS;
  resetGhTokens();
};
const declared = { owner: "fixture-org", repo: "project", account: "approver" };

/** The fake outbound action: one write through the same environment the check used. */
async function attempt(over = {}) {
  const target = ghActingTarget({ owner: "fixture-org", repo: "project" });
  let executed = 0;
  const outcome = await runOutwardAction({
    declared: over.declared ?? declared,
    resolve: over.resolve ?? (() => target.resolve()),
    execute: (current) => {
      executed += 1;
      const r = spawnSync(process.execPath, [stub, "issue", "comment", "1", "--repo", `${current.owner}/${current.repo}`, "--body", "x"], { env: target.env, encoding: "utf8" });
      return r.status;
    },
  });
  return { outcome, executed };
}

let n = 0;
async function check(name, fn) {
  setState();
  await fn();
  n++;
  console.log(`ok ${n}: ${name}`);
}

try {
  await check("the account and repository are read right before the write, then the write runs once", async () => {
    const { outcome, executed } = await attempt();
    assert.equal(outcome.ran, true);
    assert.equal(executed, 1);
    assert.deepEqual(lines(callsPath).map((c) => c.args.slice(0, 2).join(" ")), ["api user", "api repos/fixture-org/project", "issue comment"], "verify first, write last");
    assert.deepEqual(lines(writesPath).map((w) => w.repo), ["Fixture-Org/project"], "the write targets the canonical repository name that was verified");
  });

  await check("a different gh account since approval refuses the write", async () => {
    setState({ active: "someone-else" });
    const { outcome, executed } = await attempt();
    assert.equal(outcome.ran, false);
    assert.equal(outcome.refusal.code, "account-mismatch");
    assert.equal(executed, 0);
    assert.deepEqual(lines(writesPath), [], "nothing was sent");
  });

  await check("a renamed or transferred repository refuses the write", async () => {
    setState({ fullName: "Other-Org/project-renamed" });
    const { outcome } = await attempt();
    assert.equal(outcome.ran, false);
    assert.equal(outcome.refusal.code, "repository-mismatch");
    assert.deepEqual(lines(writesPath), []);
  });

  await check("an account that cannot be read refuses the write", async () => {
    setState({ failUser: true });
    const { outcome } = await attempt();
    assert.equal(outcome.refusal?.code, "account-unknown");
    assert.deepEqual(lines(writesPath), []);
  });

  await check("a repository that cannot be read refuses the write", async () => {
    setState({ failRepo: true });
    const { outcome } = await attempt();
    assert.equal(outcome.refusal?.code, "repository-unknown");
    assert.deepEqual(lines(writesPath), []);
  });

  await check("a resolver that throws refuses the write", async () => {
    const { outcome, executed } = await attempt({ resolve: () => { throw new Error("boom"); } });
    assert.equal(outcome.ran, false);
    assert.equal(outcome.refusal.code, "account-unknown");
    assert.equal(executed, 0);
  });

  await check("an action that names no account or repository is refused before anything runs", async () => {
    const { outcome } = await attempt({ declared: { owner: "fixture-org", repo: "project" } });
    assert.equal(outcome.refusal?.code, "account-unspecified");
    assert.deepEqual(lines(callsPath).filter((c) => c.args[0] === "issue"), []);
  });

  await check("an owner mapped to an account runs, and is checked, as that account", async () => {
    process.env.DODD_GH_ACCOUNTS = "fixture-org=mapped";
    const { outcome } = await attempt({ declared: { ...declared, account: "mapped" } });
    assert.equal(outcome.ran, true);
    const calls = lines(callsPath);
    assert.ok(calls.every((c) => c.args[0] === "auth" || c.token === "tok-mapped"), "the verification and the write used the same token");
    assert.equal(lines(writesPath)[0].login, "mapped");
  });

  await check("a mapping edited after approval refuses the write", async () => {
    process.env.DODD_GH_ACCOUNTS = "fixture-org=mapped"; // approved as 'approver', now acts as 'mapped'
    const { outcome } = await attempt();
    assert.equal(outcome.refusal?.code, "account-mismatch");
    assert.deepEqual(lines(writesPath), []);
  });

  await check("a refusal never carries a token", async () => {
    process.env.DODD_GH_ACCOUNTS = "fixture-org=mapped";
    const { outcome } = await attempt();
    assert.ok(!JSON.stringify(outcome).includes("tok-mapped"));
  });
  console.log(`outward-action selftest: ${n} checks passed`);
} finally {
  if (prevBin === undefined) delete process.env.DODD_GH_BIN; else process.env.DODD_GH_BIN = prevBin;
  if (prevMap === undefined) delete process.env.DODD_GH_ACCOUNTS; else process.env.DODD_GH_ACCOUNTS = prevMap;
  if (prevToken !== undefined) process.env.GH_TOKEN = prevToken;
  delete process.env.FAKE_GH_STATE;
  fs.rmSync(dir, { recursive: true, force: true });
}
