// @selftest react-server
// Activation approval through the dashboard route (R1-R6 of the G+H contract): only a
// same-origin browser request approves; digests bind the click to what the page showed;
// a request to restore approves nothing. Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/activation-route.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-dashboard-activation-"));
process.env.DODD_HOME = workspace;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;

const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const CURL = { host: HOST, "content-type": "application/json" };
const KEY = "skill:claude/alpha";

function writeSkill(text: string) {
  const dir = path.join(workspace, ".claude", "skills", "alpha");
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: alpha\ndescription: A long description of when to use this skill.\n---\n\n${text}\n`);
  fs.writeFileSync(path.join(dir, "scripts", "run.mjs"), "export const run = () => 1;\n");
}

async function main() {
  fs.mkdirSync(path.join(workspace, "content"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "{}\n");
  writeSkill("Version one.");
  const activation = await import("@dodd/activation");
  const { GET, POST } = await import("../app/api/activation/route");
  const post = (body: unknown, hdrs: Record<string, string> = BROWSER) => POST(new Request(`http://${HOST}/api/activation`, { method: "POST", headers: hdrs, body: JSON.stringify(body) }));
  const json = async (r: Response) => (await r.json()) as Record<string, unknown> & { code?: string };
  const stateText = () => (fs.existsSync(activation.stateFile(workspace)) ? fs.readFileSync(activation.stateFile(workspace), "utf8") : null);

  // The page before the first approval: paused, with the set to approve.
  const first = (await json(GET())) as { status: string; preview: { approve: { group: string; digest: string }[] } };
  assert.equal(first.status, "none");
  const expected = Object.fromEntries(first.preview.approve.map((a) => [a.group, a.digest]));
  assert.deepEqual(Object.keys(expected), [KEY]);

  // R1: approval without an owner click is refused and writes nothing.
  const current = { action: "approve-current", expected, confirmed: true };
  assert.equal((await post(current, CURL)).status, 403, "no Origin");
  assert.equal((await post(current, { ...CURL, origin: `http://${HOST}` })).status, 403, "Origin only");
  assert.equal((await post(current, { ...CURL, "sec-fetch-site": "same-origin" })).status, 403, "Sec-Fetch-Site only");
  assert.equal((await post(current, { ...BROWSER, origin: "null" })).status, 403, "Origin: null (a sandboxed frame)");
  process.env.DODD_ALLOW_REMOTE_WRITES = "1";
  try {
    const rebound = { host: "attacker.example:38472", origin: "http://attacker.example:38472", "sec-fetch-site": "same-origin", "content-type": "application/json" };
    assert.equal((await post(current, rebound)).status, 403, "a rebound Host");
  } finally {
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
  }
  assert.equal((await post({ ...current, confirmed: false })).status, 400, "unconfirmed");
  assert.equal(stateText(), null, "nothing written");
  const paused = await post({ action: "approve", group: KEY, expectedCurrentDigest: expected[KEY], expectedApprovedDigest: null, confirmed: true });
  assert.deepEqual([paused.status, (await json(paused)).code], [409, "paused"]);

  const base = await post(current);
  assert.equal(base.status, 200);
  assert.deepEqual((await json(base)).approved, [KEY]);
  assert.equal((await post(current)).status, 409, "a second approve-current is exists");

  // R2: a change after the page loaded is stale, with zero writes.
  writeSkill("Version two.");
  const page = (await json(GET())) as { pending: { group: string; state: string; current: { digest: string }; approved: { effectiveDigest: string }; members: { path: string; change: string; approvedText?: string; currentText?: string }[] }[] };
  const row = page.pending.find((p) => p.group === KEY)!;
  assert.equal(row.state, "change");
  const changed = row.members.find((m) => m.path === "SKILL.md")!;
  assert.ok(changed.approvedText?.includes("Version one.") && changed.currentText?.includes("Version two."), "the page gets the diff text");
  const approve = { action: "approve", group: KEY, expectedCurrentDigest: row.current.digest, expectedApprovedDigest: row.approved.effectiveDigest, confirmed: true };
  writeSkill("Version three.");
  const before = stateText();
  const stale = await post(approve);
  assert.deepEqual([stale.status, (await json(stale)).code], [409, "stale"]);
  assert.equal(stateText(), before);

  // R3: approval and its repeat.
  writeSkill("Version two.");
  const ok = await json(await post(approve));
  assert.equal(ok.alreadyApproved, false);
  const again = await json(await post(approve));
  assert.deepEqual([again.alreadyApproved, again.receipt], [true, ok.receipt]);

  // Invalid groups are 422 with their code.
  fs.writeFileSync(path.join(workspace, ".claude", "skills", "alpha", "blob.bin"), Buffer.from([0xff, 0xfe]));
  const invalid = await post({ ...approve, expectedCurrentDigest: null, expectedApprovedDigest: ok.digest });
  assert.deepEqual([invalid.status, (await json(invalid)).code], [422, "invalid"]);
  fs.rmSync(path.join(workspace, ".claude", "skills", "alpha", "blob.bin"));

  // R6: a request approves nothing (any caller); the restore is its own click with its own digests.
  const beforeRequest = stateText();
  assert.equal((await post({ action: "request-restore", group: KEY, toRevision: 1 }, CURL)).status, 200, "anyone local may request");
  assert.equal(stateText(), beforeRequest, "a request writes no approval");
  const withRestore = (await json(GET())) as { pending: { group: string; state: string; approved: { digest: string }; restore?: { toRevision: number; targetDigest: string } }[] };
  const r = withRestore.pending.find((p) => p.state === "restore")!;
  const restore = { action: "approve-restore", group: KEY, toRevision: 1, expectedApprovedDigest: r.approved.digest, expectedTargetDigest: r.restore!.targetDigest, confirmed: true };
  assert.equal((await post(restore, CURL)).status, 403, "restore needs the owner click");
  const restored = await json(await post(restore));
  assert.equal(restored.revision, 3);
  assert.equal((await post(restore)).status, 409, "the same restore again: the approved revision moved (stale)");
  assert.equal(((await json(await post({ ...restore, toRevision: 42, expectedApprovedDigest: restored.digest }))).code), "unavailable");
  const receipts = ((await json(GET())) as { receipts: { action: string }[] }).receipts;
  assert.deepEqual(receipts.map((x) => x.action), ["restore", "approve", "baseline"]);

  // R5: a damaged state refuses single approvals; approve-current with replaceDamaged recovers.
  fs.writeFileSync(activation.stateFile(workspace), "{");
  const corrupt = (await json(GET())) as { status: string; preview: { approve: { group: string; digest: string }[] } };
  assert.equal(corrupt.status, "corrupt");
  assert.equal((await json(await post(approve))).code, "paused");
  const exp2 = Object.fromEntries(corrupt.preview.approve.map((a) => [a.group, a.digest]));
  assert.equal((await json(await post({ action: "approve-current", expected: exp2, confirmed: true }))).code, "exists");
  assert.equal((await post({ action: "approve-current", expected: exp2, confirmed: true, replaceDamaged: true })).status, 200);
  assert.ok(fs.readdirSync(path.dirname(activation.stateFile(workspace))).some((n) => n.startsWith("state.json.damaged-")));

  // Bad requests.
  assert.equal((await post({ action: "approve", group: KEY, expectedCurrentDigest: "x", expectedApprovedDigest: null, confirmed: true })).status, 400);
  assert.equal((await post({ action: "approve-everything", confirmed: true })).status, 400);

  console.log("activation route selftest: ok");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
