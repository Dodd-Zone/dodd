// @selftest react-server
// Applying a knowledge update is the user's click on the dashboard review page
// (docs/project-context.md, "Deliberate knowledge updates"): only a same-origin
// browser request from a trusted host applies a single or related proposal. A curl
// or an agent's fetch writes nothing; the page applies the exact reviewed revision
// once, with its receipt. Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/knowledge-approval.selftest.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-dashboard-knowledge-"));
process.env.DODD_HOME = workspace;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;

const put = (rel: string, text: string) => {
  const file = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const CURL = { host: HOST, "content-type": "application/json" };

async function main() {
  put("dodd.config.yaml", "{}\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n");
  const guide = put("content/projects/atlas/README.md", "# Notes\nOriginal guidance.\n");
  const method = put("content/projects/atlas/method.md", "Original method.\n");
  put("project-context.yaml", "version: 1\nsources:\n  - {id: atlas, path: projects/atlas/README.md, owner: AA}\n  - {id: atlas-method, path: projects/atlas/method.md, owner: AA}\n");
  const { POST } = await import("../app/api/knowledge-updates/route");
  const post = async (headers: Record<string, string>, body: unknown) => {
    const res = await POST(new Request(`http://${HOST}/api/knowledge-updates`, { method: "POST", headers, body: JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const updates = path.join(workspace, ".dodd", "knowledge-updates");
  const stateFiles = () => (fs.existsSync(updates) ? fs.readdirSync(updates).sort().join(",") : "");
  const sources = () => [guide, method].map((f) => fs.readFileSync(f, "utf8")).join("|");

  // An agent can still propose through the same route (no browser needed).
  const single = await post(CURL, { action: "propose", project: "AA", sourceId: "atlas", expectedDigest: hash(fs.readFileSync(guide, "utf8")), text: "# Notes\nReviewed guidance.\n", reason: "Clarify the procedure." });
  assert.equal(single.status, 200, "a proposal needs no browser");
  const apply = { action: "apply", project: "AA", proposalId: single.body.id, reviewedDigest: single.body.nextDigest, confirmed: true };

  // Every request that is not the dashboard page's own click is refused before any write.
  const beforeSources = sources(), beforeState = stateFiles();
  const refused = await post(CURL, apply);
  assert.equal(refused.status, 403, "a request with no Origin (curl, an agent's fetch) cannot apply");
  assert.equal(refused.body.code, "browser-only");
  assert.equal((await post({ ...CURL, origin: `http://${HOST}` }, apply)).status, 403, "an Origin without Sec-Fetch-Site is refused");
  assert.equal((await post({ ...CURL, "sec-fetch-site": "same-origin" }, apply)).status, 403, "Sec-Fetch-Site without an Origin is refused");
  assert.equal((await post({ ...BROWSER, "sec-fetch-site": "same-site" }, apply)).status, 403, "a same-site (not same-origin) request is refused");
  assert.equal((await post({ ...BROWSER, origin: "null" }, apply)).status, 403, "Origin: null (a sandboxed or file page) is refused");
  assert.equal((await post({ ...BROWSER, origin: "http://localhost:38472" }, apply)).status, 403, "an Origin whose host differs from Host is refused");
  process.env.DODD_ALLOW_REMOTE_WRITES = "1";
  try {
    const rebound = { host: "attacker.example:38472", origin: "http://attacker.example:38472", "sec-fetch-site": "same-origin", "content-type": "application/json" };
    assert.equal((await post(rebound, apply)).status, 403, "an untrusted host is refused even with remote writes allowed");
  } finally {
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
  }
  assert.equal(sources(), beforeSources, "a refused apply leaves every source unchanged");
  assert.equal(stateFiles(), beforeState, "a refused apply writes no receipt");

  // The page's click applies the exact reviewed revision once, with its receipt.
  assert.equal((await post(BROWSER, { ...apply, reviewedDigest: hash("other") })).status, 409, "a digest other than the reviewed one is refused");
  const applied = await post(BROWSER, apply);
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  assert.equal(applied.body.alreadyApplied, false);
  assert.equal(fs.readFileSync(guide, "utf8"), "# Notes\nReviewed guidance.\n", "the reviewed revision is the one written");
  const receipt = JSON.parse(fs.readFileSync(path.join(updates, `${single.body.id}.receipt.json`), "utf8"));
  assert.equal(receipt.status, "applied");
  assert.equal(receipt.nextDigest, single.body.nextDigest, "the receipt names the reviewed revision");
  assert.equal((await post(BROWSER, apply)).body.alreadyApplied, true, "a repeated click has one effect");

  // A related set: refused from a non-browser caller, applied as a whole from the page.
  const related = await post(CURL, { action: "propose-related", project: "AA", reason: "Keep the guide and its method in sync.", files: [
    { sourceId: "atlas", expectedDigest: hash(fs.readFileSync(guide, "utf8")), text: "Revised guide.\n" },
    { sourceId: "atlas-method", expectedDigest: hash(fs.readFileSync(method, "utf8")), text: "Revised method.\n" },
  ] });
  assert.equal(related.status, 200, JSON.stringify(related.body));
  const applySet = { action: "apply", project: "AA", proposalId: related.body.id, reviewedDigest: related.body.revisionSetDigest, confirmed: true };
  const beforeSet = sources(), beforeSetState = stateFiles();
  assert.equal((await post(CURL, applySet)).status, 403, "a related set cannot be applied without the page");
  assert.equal(sources(), beforeSet);
  assert.equal(stateFiles(), beforeSetState);
  const setApplied = await post(BROWSER, applySet);
  assert.equal(setApplied.status, 200, JSON.stringify(setApplied.body));
  assert.equal(sources(), "Revised guide.\n|Revised method.\n", "every file of the set holds its reviewed text");
  const setReceipt = JSON.parse(fs.readFileSync(path.join(updates, `${related.body.id}.receipt.json`), "utf8"));
  assert.equal(setReceipt.status, "applied");
  assert.equal(setReceipt.revisionSetDigest, related.body.revisionSetDigest);

  // Declining is the page's click too: every other caller is refused and nothing is written.
  const next = await post(CURL, { action: "propose", project: "AA", sourceId: "atlas", expectedDigest: hash("Revised guide.\n"), text: "Another guide.\n", reason: "Say it again." });
  const decline = { action: "decline", project: "AA", id: next.body.id, expected: next.body.nextDigest, reason: "No." };
  const undecided = stateFiles();
  process.env.DODD_ALLOW_REMOTE_WRITES = "1";
  try {
    for (const headers of [CURL, { ...CURL, origin: `http://${HOST}` }, { ...CURL, "sec-fetch-site": "same-origin" }, { ...BROWSER, "sec-fetch-site": "cross-site" }, { ...BROWSER, origin: "http://localhost:38472" },
      { ...BROWSER, host: "attacker.example:38472", origin: "http://attacker.example:38472" }] as Record<string, string>[]) {
      const r = await post(headers, decline);
      assert.deepEqual([r.status, r.body.code], [403, "browser-only"], JSON.stringify(headers));
    }
  } finally {
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
  }
  const invalid = await post(BROWSER, { ...decline, expected: "x" });
  assert.deepEqual([invalid.status, /^Invalid decline\./.test(invalid.body.error), /apply|application/.test(invalid.body.error)], [400, true, false], "an invalid decline is told about a decline");
  assert.equal(stateFiles(), undecided, "a refused decline writes nothing");
  assert.equal((await post(BROWSER, decline)).status, 200);
  assert.equal((await post(BROWSER, { action: "apply", project: "AA", proposalId: next.body.id, reviewedDigest: next.body.nextDigest, confirmed: true })).body.reason, "decided", "a declined update is never applied");
  assert.equal(sources(), "Revised guide.\n|Revised method.\n");

  console.log("control-plane knowledge approval selftest: ok");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
