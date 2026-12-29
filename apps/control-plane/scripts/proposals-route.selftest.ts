// @selftest react-server
// POST /api/proposals through the route (audit K1): opening a GitHub issue from a
// proposal is an owner click. A request that is not the dashboard page's own (curl, an
// agent's fetch) gets 403 browser-only and gh is never run, forced or not; the page's
// same-origin click posts, and only that click can force past a leak-scan finding.
// The other actions keep answering any local caller. Temp workspace and a stub gh
// (DODD_GH_BIN) only; nothing reaches GitHub.
//
//   node --conditions=react-server --import tsx scripts/proposals-route.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-proposals-route-"));
const ghDir = fs.mkdtempSync(path.join(tmpdir(), "dodd-proposals-route-gh-"));
const callLog = path.join(ghDir, "calls.jsonl");
const stub = path.join(ghDir, "fake-gh.mjs");
const dropped = path.join(ghDir, "dropped");
const saved: Record<string, string | undefined> = {};
for (const key of ["DODD_HOME", "DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_BIN", "DODD_GH_ACCOUNTS", "GH_TOKEN", "LEAK_SCAN_DENYLIST", "DODD_STAGING"]) saved[key] = process.env[key];
process.env.DODD_HOME = workspace;
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_ACCOUNTS", "DODD_STAGING"]) delete process.env[key];
process.env.DODD_GH_BIN = stub;
// An explicit token: gh runs as it, with no account lookup.
process.env.GH_TOKEN = "tok-selftest";
// A fixture term the leak scan's --text rules refuse.
process.env.LEAK_SCAN_DENYLIST = "quokkaleak";

const HOST = "127.0.0.1:38472";
const BROWSER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };
const CURL = { host: HOST, "content-type": "application/json" };

fs.writeFileSync(stub, [
  'import fs from "node:fs";',
  "const a = process.argv.slice(2);",
  `fs.appendFileSync(${JSON.stringify(callLog)}, JSON.stringify(a) + "\\n");`,
  // A title with "Unanswered": the first create gets no answer, as when the network drops.
  'if (a[1] === "create" && a.join(" ").includes("Unanswered") && !fs.existsSync(' + JSON.stringify(dropped) + ')) { fs.writeFileSync(' + JSON.stringify(dropped) + ', ""); console.error("context deadline exceeded"); process.exit(1); }',
  'if (a[0] === "issue" && a[1] === "create") { console.log("https://github.com/o/r/issues/" + (fs.readFileSync(' + JSON.stringify(callLog) + ', "utf8").trim().split("\\n").length)); process.exit(0); }',
  "process.exit(0);",
  "",
].join("\n"));
const ghCalls = (): string[][] => (fs.existsSync(callLog) ? fs.readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as string[]) : []);

const item = (cid: string, title: string, summary: string) => ({
  cid,
  status: "pending",
  draft: { title, summary, layer: "core" },
  source: { path: "missions/general/sessions/2026-12-15-fixture/summary.md", date: "2026-12-15" },
  mentions: [],
});

async function main() {
  fs.mkdirSync(path.join(workspace, "content"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".dodd", "proposals"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "modules:\n  dodd-improve:\n    config:\n      proposalsRepo: o/r\n");
  fs.writeFileSync(path.join(workspace, ".dodd", "proposals", "queue.json"), JSON.stringify({
    version: 1,
    seen: {},
    backfilled: null,
    items: [
      item("p-clean", "Cache the brief", "The brief is rebuilt on every call."),
      item("p-leak", "Name the quokkaleak host", "It mentions quokkaleak, which the leak scan refuses."),
      item("p-task", "Make it a task", "Any local caller may turn this into a task."),
      item("p-lost", "Unanswered idea", "GitHub does not answer the first time."),
    ],
  }, null, 1));

  const { POST } = await import("../app/api/proposals/route");
  const post = (body: unknown, hdrs: Record<string, string> = BROWSER) => POST(new Request(`http://${HOST}/api/proposals`, { method: "POST", headers: hdrs, body: JSON.stringify(body) }));
  const json = async (r: Response) => (await r.json()) as Record<string, unknown> & { code?: string; error?: string; status?: string; needsConfirm?: boolean; outcome?: { ref?: string } };
  const statusOf = (cid: string) => (JSON.parse(fs.readFileSync(path.join(workspace, ".dodd", "proposals", "queue.json"), "utf8")) as { items: { cid: string; status: string }[] }).items.find((i) => i.cid === cid)?.status;

  // An agent's request: refused before anything is read or posted, with or without force.
  for (const [label, hdrs] of [
    ["no Origin (curl)", CURL],
    ["Origin only", { ...CURL, origin: `http://${HOST}` }],
    ["Sec-Fetch-Site only", { ...CURL, "sec-fetch-site": "same-origin" }],
    ["Origin: null (a sandboxed frame)", { ...BROWSER, origin: "null" }],
    ["a cross-site page", { ...BROWSER, origin: "http://evil.example", "sec-fetch-site": "cross-site" }],
  ] as const) {
    for (const force of [false, true]) {
      const r = await post({ cid: "p-clean", action: "issue", force }, hdrs);
      const body = await json(r);
      assert.deepEqual([r.status, body.code], [403, "browser-only"], `${label}, force ${force}`);
      assert.match(String(body.error), /Review page \(\/review\)/);
    }
  }
  const forced = await post({ cid: "p-leak", action: "issue", force: true }, CURL);
  assert.deepEqual([forced.status, (await json(forced)).code], [403, "browser-only"], "an agent cannot force past the leak scan");
  process.env.DODD_ALLOW_REMOTE_WRITES = "1";
  try {
    const rebound = { host: "attacker.example:38472", origin: "http://attacker.example:38472", "sec-fetch-site": "same-origin", "content-type": "application/json" };
    assert.equal((await post({ cid: "p-clean", action: "issue" }, rebound)).status, 403, "a rebound Host");
  } finally {
    delete process.env.DODD_ALLOW_REMOTE_WRITES;
  }
  assert.deepEqual(ghCalls(), [], "gh never ran for a refused request");
  assert.equal(statusOf("p-clean"), "pending");
  assert.equal(statusOf("p-leak"), "pending");

  // Other actions still answer any local caller: preview and task.
  const preview = await post({ cid: "p-leak", action: "preview" }, CURL);
  assert.equal(preview.status, 200);
  const previewed = await json(preview);
  assert.ok(Number(previewed.findings) > 0, "the preview shows the leak-scan finding");
  assert.equal(previewed.earlier, null, "nothing was tried before");
  const task = await post({ cid: "p-task", action: "task" }, CURL);
  assert.equal(task.status, 200, "an agent can still make a task");
  assert.equal(statusOf("p-task"), "task");

  // The owner's click: a clean proposal is posted once.
  const opened = await post({ cid: "p-clean", action: "issue" });
  const openedBody = await json(opened);
  assert.equal(opened.status, 200, JSON.stringify(openedBody));
  assert.equal(openedBody.status, "issue");
  assert.match(String(openedBody.outcome?.ref), /^https:\/\/github\.com\/o\/r\/issues\/\d+$/);
  assert.equal(ghCalls().filter((c) => c[0] === "issue" && c[1] === "create").length, 1);
  assert.ok(ghCalls()[0].includes("o/r"), "posted to the configured repo");

  // The owner's click on a finding: confirm first (409), then the forced click posts.
  const before = ghCalls().length;
  const confirm = await post({ cid: "p-leak", action: "issue" });
  const confirmBody = await json(confirm);
  assert.deepEqual([confirm.status, confirmBody.needsConfirm], [409, true], JSON.stringify(confirmBody));
  assert.equal(ghCalls().length, before, "nothing posted before the confirmation");
  const ownerForced = await post({ cid: "p-leak", action: "issue", force: true });
  assert.equal(ownerForced.status, 200, JSON.stringify(await json(ownerForced.clone())));
  assert.equal(statusOf("p-leak"), "issue");
  assert.equal(ghCalls().length, before + 1);

  // gh gives no answer: the next click posts nothing until the owner has confirmed that attempt.
  assert.equal((await post({ cid: "p-lost", action: "issue" })).status, 500);
  const creates = () => ghCalls().filter((c) => c[1] === "create").length;
  const tried = creates();
  const asks = await post({ cid: "p-lost", action: "issue" });
  const asked = await json(asks);
  assert.deepEqual([asks.status, typeof asked.again, creates()], [409, "string", tried], JSON.stringify(asked));
  assert.match(String(asked.error), /look at https:\/\/github\.com\/o\/r\/issues/);
  // Reading the text says so before anything is sent, and names the same attempt.
  const { earlier } = (await json(await post({ cid: "p-lost", action: "preview" }))) as { earlier?: { attempt: string; issues: string; words: string } | null };
  assert.deepEqual([earlier?.attempt, earlier?.issues], [asked.again, "https://github.com/o/r/issues"]);
  assert.match(earlier!.words, /the issue may be on GitHub\. Before you post it again, look at/);
  assert.equal((await json(await post({ cid: "p-task", action: "done", note: "x", expectedSent: "0".repeat(64) }))).reason, "changed");
  assert.equal((await post({ cid: "p-lost", action: "issue", again: "another" })).status, 409, "another attempt than the one that stands");
  assert.equal(creates(), tried);
  const confirmed = await post({ cid: "p-lost", action: "issue", again: asked.again });
  assert.equal(confirmed.status, 200, JSON.stringify(await json(confirmed.clone())));
  assert.deepEqual([statusOf("p-lost"), creates()], ["issue", tried + 1]);

  // One that became an issue or a task is marked done as it was shown. A changed one is refused, and so is one that is done; both stay as they are.
  const { readProposals, shownDigest } = await import("@dodd/lessons");
  const stored = (cid: string) => readProposals(workspace).items.find((i) => i.cid === cid)!;
  const queue = path.join(workspace, ".dodd", "proposals", "queue.json");
  // One over the weekly limit isn't offered. Once it is, it waits since then and not since it was written.
  {
    const { getProposalsState } = await import("@/lib/data/proposals");
    const text = fs.readFileSync(queue, "utf8"), q = JSON.parse(text) as { items: object[] };
    const late = { cid: "p-late", source: { path: "content/x.md" }, draft: { title: "Late", summary: "Late." }, created: "2026-12-01T00:00:00.000Z" };
    const shown = (more: object) => {
      fs.writeFileSync(queue, JSON.stringify({ ...q, items: [...q.items, { ...late, ...more }] }));
      return getProposalsState().pending.find((i) => i.cid === "p-late")?.created;
    };
    assert.equal(shown({ status: "deferred" }), undefined);
    // Nobody decided it, and no answer says so.
    const { loadReviewItem } = await import("@/lib/data/review-item"), refused = await post({ cid: "p-late", action: "reject" }), said = await json(refused);
    assert.deepEqual([(await loadReviewItem("proposal:p-late")).status, refused.status, said.reason], ["unknown", 409, undefined]);
    assert.match(String(said.error), /held back over the weekly limit/);
    assert.equal(shown({ status: "pending", admittedAt: "2026-12-20T00:00:00.000Z" }), "2026-12-20T00:00:00.000Z");
    fs.writeFileSync(queue, text);
  }
  for (const cid of ["p-task", "p-clean"]) {
    const was = stored(cid), expectedSent = shownDigest("sent-proposal", was), text = fs.readFileSync(queue, "utf8");
    const done = (more: object = {}) => post({ cid, action: "done", note: "Built in #12", expectedSent, ...more });
    const refused = async (r: Response, reason: string | undefined, status = 409) => assert.deepEqual([r.status, (await json(r)).reason], [status, reason], cid);
    fs.writeFileSync(queue, text.replace(JSON.stringify(was.draft.summary), JSON.stringify("Another text.")));
    const edited = fs.readFileSync(queue, "utf8");
    assert.notEqual(edited, text);
    await refused(await done(), "changed");
    assert.equal(fs.readFileSync(queue, "utf8"), edited, "a changed idea stays as it is");
    fs.writeFileSync(queue, text);
    await refused(await done({ expectedSent: "no digest" }), undefined, 400);
    await refused(await done({ action: "reject" }), undefined, 400);
    assert.equal(fs.readFileSync(queue, "utf8"), text);
    const answer = await done();
    assert.equal(answer.status, 200, JSON.stringify(await json(answer.clone())));
    assert.deepEqual([stored(cid).status, stored(cid).outcome], ["done", { ref: was.outcome!.ref, note: "Built in #12", was: was.status }]);
    const after = fs.readFileSync(queue, "utf8");
    await refused(await done({ note: "Built elsewhere" }), "decided");
    assert.equal(fs.readFileSync(queue, "utf8"), after);
  }

  // A damaged list: the answer has the reason in words, so the page says that nothing was decided. The file stays as it is.
  const { outcomeOf } = await import("../lib/review-decision");
  const kept = fs.readFileSync(queue, "utf8");
  for (const [text, why] of [["{", /^Invalid queue JSON: /], [JSON.stringify({ ...JSON.parse(kept), version: 99 }), /^Unsupported or invalid queue state: /]] as const) {
    fs.writeFileSync(queue, text);
    const answer = await post({ cid: "p-leak", action: "reject" }), body = await json(answer);
    assert.equal(answer.status, 500);
    assert.match(body.error ?? "", why);
    assert.deepEqual(outcomeOf({ label: "Reject", effect: "rejected" } as unknown as Parameters<typeof outcomeOf>[0], answer.status, body), { state: "failed", message: "Nothing was decided: the file with this list is damaged. It has to be repaired first.", details: body.error });
    assert.equal(fs.readFileSync(queue, "utf8"), text);
  }
  fs.writeFileSync(queue, kept);

  console.log("proposals route: issue is an owner click; agents get browser-only and cannot force; a sent idea is marked done as it was shown (passed)");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const dir of [workspace, ghDir]) fs.rmSync(dir, { recursive: true, force: true });
  });
