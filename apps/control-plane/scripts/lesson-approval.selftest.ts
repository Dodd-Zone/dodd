// @selftest react-server
// Lesson approval through the dashboard routes (docs/lessons.md, "Approving lesson
// changes"): only a same-origin browser request approves; accept from the page is
// active at once, from anything else it waits; escalate refuses a pending lesson.
// Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/lesson-approval.selftest.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-dashboard-lessons-"));
process.env.DODD_HOME = workspace;
delete process.env.DODD_TRUSTED_HOSTS;
delete process.env.DODD_ALLOW_REMOTE_WRITES;

const lessonsDir = path.join(workspace, "content", "vault", "lessons");
function writeLesson(id: string, extra = "") {
  fs.mkdirSync(path.join(lessonsDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(lessonsDir, id, "README.md"),
    `---\ntype: lesson\nid: ${id}\ntitle: Title ${id}\nsummary: Summary for ${id}.\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\n  input: ["deploy"]\ncreated: 2026-10-01\nlast_verified: 2026-10-23\n${extra}---\n\nBody.\n`,
  );
}

const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const CURL = { host: HOST, "content-type": "application/json" };

async function main() {
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "{}\n");
  writeLesson("alpha");
  writeLesson("beta");
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(workspace, (id) => fs.readFileSync(path.join(lessonsDir, id, "README.md"), "utf8"));
  const { POST: lessonPost } = await import("../app/api/lessons/[id]/route");
  const { POST: candidatePost } = await import("../app/api/lessons/candidates/route");
  const { POST: lessonsPost } = await import("../app/api/lessons/route");
  const approveCurrent = (headers: Record<string, string>, body: unknown) =>
    lessonsPost(new Request(`http://${HOST}/api/lessons`, { method: "POST", headers, body: JSON.stringify(body) }));
  const shownSet = () => Object.fromEntries(lessons.currentSetPreview(workspace).approve.map((a) => [a.id, a.digest]));
  const post = (id: string, body: unknown, headers: Record<string, string>) =>
    lessonPost(new Request(`http://${HOST}/api/lessons/${id}`, { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  const pendingIds = () => lessons.loadLessons(workspace, { useCache: false }).pending.map((p) => `${p.id}:${p.kind}`).sort().join(",");
  const stateText = () => fs.readFileSync(lessons.activationsFile(workspace), "utf8");

  // 6. The approve route: browser only, confirmed, digest-bound, idempotent.
  writeLesson("beta", "always: true\n");
  const p = lessons.pendingApprovals(workspace).find((x) => x.id === "beta")!;
  const approve = { action: "approve", expectedCurrentDigest: p.currentDigest, expectedApprovedDigest: p.approvedDigest, confirmed: true };
  const before = stateText();
  assert.equal((await post("beta", approve, CURL)).status, 403, "a request with no Origin is refused");
  assert.equal((await post("beta", approve, { ...CURL, origin: `http://${HOST}` })).status, 403, "an Origin without Sec-Fetch-Site is refused");
  assert.equal((await post("beta", approve, { ...CURL, "sec-fetch-site": "same-origin" })).status, 403, "Sec-Fetch-Site without an Origin is refused");
  // A DNS-rebinding page names itself as Origin and Host; with remote writes allowed the
  // middleware does not check Host, so the approve route must (only trusted hosts).
  process.env.DODD_ALLOW_REMOTE_WRITES = "1";
  try {
    const rebound = { host: "attacker.example:38472", origin: "http://attacker.example:38472", "sec-fetch-site": "same-origin", "content-type": "application/json" };
    assert.equal((await post("beta", approve, rebound)).status, 403, "an untrusted host is refused even with remote writes allowed");
  } finally {
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
  }
  assert.equal((await post("beta", approve, { ...BROWSER, origin: "http://evil.example" })).status, 403, "a cross-origin request is refused");
  assert.equal((await post("beta", approve, { ...BROWSER, "sec-fetch-site": "same-site" })).status, 403, "a same-site request is refused");
  assert.equal((await post("beta", { ...approve, confirmed: false }, BROWSER)).status, 400, "an unconfirmed approval is refused");
  const stale = await post("beta", { ...approve, expectedCurrentDigest: p.approvedDigest }, BROWSER);
  assert.equal(stale.status, 409, "a stale digest is a conflict");
  assert.equal(((await stale.json()) as { code: string }).code, "stale");
  assert.equal(stateText(), before, "refused approvals write nothing");
  assert.equal(pendingIds(), "beta:change");
  const ok = await post("beta", approve, BROWSER);
  assert.equal(ok.status, 200);
  assert.equal(((await ok.json()) as { alreadyApproved: boolean }).alreadyApproved, false);
  assert.equal(pendingIds(), "");
  const approvedAt = (JSON.parse(stateText()) as { lessons: Record<string, { approvedAt: string }> }).lessons.beta.approvedAt;
  const again = await post("beta", approve, BROWSER);
  assert.equal(((await again.json()) as { alreadyApproved: boolean }).alreadyApproved, true, "a repeat returns alreadyApproved");
  assert.equal((JSON.parse(stateText()) as { lessons: Record<string, { approvedAt: string }> }).lessons.beta.approvedAt, approvedAt, "a repeat keeps approvedAt");

  // 4. Escalate: 409 while pending; on a clean lesson the page applies and approves.
  writeLesson("alpha", "always: true\n");
  assert.equal(pendingIds(), "alpha:change");
  const alphaFile = fs.readFileSync(path.join(lessonsDir, "alpha", "README.md"), "utf8");
  const blocked = await post("alpha", { action: "escalate", rung: 5 }, BROWSER);
  assert.equal(blocked.status, 409, "escalating a pending lesson is a conflict");
  assert.equal(fs.readFileSync(path.join(lessonsDir, "alpha", "README.md"), "utf8"), alphaFile, "a refused escalation writes nothing");
  const escalated = await post("beta", { action: "escalate", rung: 5 }, BROWSER);
  assert.equal(escalated.status, 200);
  const escalatedBody = (await escalated.json()) as { approved: boolean; pending: boolean };
  assert.equal(escalatedBody.approved, true);
  assert.equal(escalatedBody.pending, false);
  assert.equal(pendingIds(), "alpha:change", "the page's escalation is approved at once");
  assert.equal(lessons.loadLessons(workspace, { useCache: false }).lessons.find((l) => l.id === "beta")?.guard, "ask");

  // 3. Verify never approves a pending change.
  assert.equal((await post("alpha", { action: "verify" }, CURL)).status, 200);
  assert.equal(pendingIds(), "alpha:change");

  // What goes wrong is said without a path of this computer, whatever is broken: the file, its folder or the queue.
  const betaFile = path.join(lessonsDir, "beta", "README.md");
  const queueFile = path.join(workspace, ".dodd", "lessons", "queue.json");
  const [betaText, queueText, stateWas] = [betaFile, queueFile, lessons.activationsFile(workspace)].map((f) => fs.readFileSync(f, "utf8"));
  const refused = async (what: string, body: unknown, status: number, words: RegExp) => {
    const res = await post("beta", body, BROWSER);
    const { error = "", approvalError = "" } = (await res.json()) as { error?: string; approvalError?: string };
    assert.equal(res.status, status, what);
    assert.match(error + approvalError, words, what);
    assert.ok(![workspace, path.basename(workspace), tmpdir()].some((p) => (error + approvalError).includes(p)), `${what}: ${error}`);
  };
  const verify = { action: "verify" };
  for (const broken of ["No frontmatter.\n", "---\ntitle: a: b\n---\n"]) {
    fs.writeFileSync(betaFile, broken);
    await refused("a damaged file", verify, 500, /^In content\/vault\/lessons\/beta\/README\.md the fields at the top are missing or damaged\. Correct the file/);
    assert.equal(fs.readFileSync(betaFile, "utf8"), broken, "nothing is written");
  }
  fs.rmSync(betaFile);
  await refused("a removed lesson", verify, 400, /^no lesson "beta"$/);
  fs.mkdirSync(betaFile);
  await refused("a folder in place of the file", verify, 500, /^The file content\/vault\/lessons\/beta\/README\.md can't be read or written: the system says E[A-Z]+\./);
  fs.rmdirSync(betaFile);
  fs.writeFileSync(betaFile, betaText!);
  if (process.getuid?.() !== 0) {
    const rights = (...args: string[]) => execFileSync("icacls", [betaFile, ...args], { stdio: "ignore", windowsHide: true });
    if (process.platform === "win32") rights("/deny", "*S-1-1-0:(RD)");
    else fs.chmodSync(betaFile, 0);
    try {
      await refused("no right to the file", verify, 500, /README\.md can't be read or written: the system says E[A-Z]+\./);
    } finally {
      if (process.platform === "win32") rights("/remove:d", "*S-1-1-0");
      else fs.chmodSync(betaFile, 0o644);
    }
  }
  fs.writeFileSync(queueFile, "{");
  await refused("a damaged queue", { action: "escalate", rung: 4 }, 500, /^The file \.dodd\/lessons\/queue\.json is damaged/);
  for (const [file, text] of [[betaFile, betaText], [queueFile, queueText], [lessons.activationsFile(workspace), stateWas]]) fs.writeFileSync(file!, text!);
  assert.equal((await post("beta", verify, BROWSER)).status, 200, "right again after the repair");
  assert.equal(pendingIds(), "alpha:change");

  // 5. Accept: from the page it is active at once; from a script it waits.
  const fromPage = lessons.addCandidate(workspace, { source: { kind: "migration", path: "page.md" }, draft: { title: "From the page", summary: "Accepted in the browser." } });
  const fromScript = lessons.addCandidate(workspace, { source: { kind: "migration", path: "script.md" }, draft: { title: "From a script", summary: "Accepted by curl." } });
  const accept = (cid: string, id: string, headers: Record<string, string>) =>
    candidatePost(new Request(`http://${HOST}/api/lessons/candidates`, { method: "POST", headers, body: JSON.stringify({ cid, action: "accept", edits: { id, prompt: "keyword" } }) }));
  const pageAccept = (await (await accept(fromPage.cid, "from-page", BROWSER)).json()) as { approved: boolean };
  const scriptAccept = (await (await accept(fromScript.cid, "from-script", CURL)).json()) as { approved: boolean; pending: boolean };
  assert.equal(pageAccept.approved, true);
  assert.equal(scriptAccept.approved, false);
  assert.equal(scriptAccept.pending, true);
  const served = lessons.loadLessons(workspace, { useCache: false }).lessons.map((l) => l.id);
  assert.ok(served.includes("from-page"), "a lesson accepted on the page is active at once");
  assert.ok(!served.includes("from-script"), "a lesson accepted by a script is not active");
  assert.equal(pendingIds(), "alpha:change,from-script:new");

  // "Approve current lessons": refused while lessons are approved here.
  const intactBefore = stateText();
  const intact = await approveCurrent(BROWSER, { action: "approve-current", expected: shownSet(), confirmed: true });
  assert.equal(intact.status, 409, "approve-current over an intact state is a conflict");
  assert.equal(((await intact.json()) as { code: string }).code, "exists");
  assert.equal(stateText(), intactBefore, "a refused approve-current writes nothing");

  // With the state lost, nothing is served until the click; the click approves exactly what was shown.
  fs.rmSync(lessons.activationsFile(workspace));
  assert.equal(lessons.loadLessons(workspace, { useCache: false }).lessons.length, 0, "with no approval state nothing is served");
  const shown = shownSet();
  const body = { action: "approve-current", expected: shown, confirmed: true };
  assert.equal((await approveCurrent(CURL, body)).status, 403, "approve-current from a script is refused");
  assert.equal((await approveCurrent({ ...BROWSER, origin: "http://evil.example", "sec-fetch-site": "cross-site" }, body)).status, 403, "a cross-site approve-current is refused");
  assert.equal((await approveCurrent(BROWSER, { action: "approve-current", expected: shown })).status, 400, "an unconfirmed approve-current is refused");
  assert.equal((await approveCurrent(BROWSER, { action: "approve-current", confirmed: true })).status, 400, "approve-current without the shown set is refused");
  const staleSet = await approveCurrent(BROWSER, { ...body, expected: { ...shown, alpha: "0".repeat(64) } });
  assert.equal(staleSet.status, 409, "a set other than the one on disk is stale");
  assert.ok(!fs.existsSync(lessons.activationsFile(workspace)), "a refused approve-current writes nothing");
  const okCurrent = await approveCurrent(BROWSER, body);
  assert.equal(okCurrent.status, 200);
  const after = lessons.loadLessons(workspace, { useCache: false });
  assert.deepEqual(after.lessons.map((l) => l.id).sort(), Object.keys(shown).sort(), "exactly the shown set is approved and served");

  // Needs you counts the changes waiting for approval.
  const { buildAttention } = await import("../lib/data/attention");
  const items = buildAttention({ jobs: [], reports: [], inbound: null, ci: null, rules: [], lessons: { pending: 0, approvals: 2, errors: 0, recurredAfterInjection: [] } });
  const paused = buildAttention({ jobs: [], reports: [], inbound: null, ci: null, rules: [], lessons: { pending: 0, paused: 3, errors: 0, recurredAfterInjection: [] } }).find((i) => i.id === "lessons:paused");
  assert.ok(paused && paused.title === "Lessons are paused on this machine" && /3 lessons held back: approve the current set in Review, then each one that isn't committed yet/.test(paused.reason) && paused.href === "/review?kind=lesson", "Needs you says lessons are paused");
  const item = items.find((i) => i.id === "lessons:approvals");
  assert.ok(item && /2 lesson changes waiting for approval/.test(item.title) && item.href === "/review?kind=lesson", JSON.stringify(items));

  console.log("Lesson approval routes passed: browser-only approve, stale and repeat handling, escalate conflicts, accept from page versus script, Needs you.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(workspace, { recursive: true, force: true }));
