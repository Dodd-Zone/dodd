// @selftest react-server
// A lesson from "Accept" to delivery on a machine that has approved nothing yet (lib/data/review-queue.ts, lib/review-reader.ts):
//   - with nothing to approve, Review says nothing is paused; the notice comes with the first skill;
//   - after Accept the lesson is named as left out of the set, with the two approvals that are left, and no commit is needed;
//   - a request that doesn't come from the dashboard's own page approves neither the set nor the lesson, and writes nothing.
// Temp workspace only.
//
//   node --conditions=react-server --import tsx scripts/review-first-approval.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "dodd-first-approval-")));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_GH_ACCOUNTS", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];

const HOST = "127.0.0.1:38472";
const OWNER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin" };
/** What an agent's tools can send: no browser headers, an origin it made up, and a page of another site. */
const AGENTS: Record<string, string>[] = [{ host: HOST }, { host: HOST, origin: "http://dodd.example", "sec-fetch-site": "same-origin" }, { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "cross-site" }];
const request = (route: string, headers: Record<string, string>, body: object) => new Request(`http://${HOST}${route}`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const git = (...args: string[]) => assert.equal(spawnSync("git", ["-C", workspace, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { windowsHide: true }).status, 0, args.join(" "));
  fs.mkdirSync(path.join(workspace, "content", "vault", "lessons"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "content", "README.md"), "# Content\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "start");

  const { addCandidate, writeSkill } = await import("../e2e/fixtures/review.mjs");
  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const { stepsLeft } = await import("../lib/review-paused");
  const lessons = await import("@dodd/lessons");
  const activation = await import("@dodd/activation");
  const set = (await import("../app/api/lessons/route")).POST;
  const one = (await import("../app/api/lessons/[id]/route")).POST;
  const candidates = (await import("../app/api/lessons/candidates/route")).POST;

  await check("with nothing to approve, nothing is said to be paused, and nothing is approved by saying so", async () => {
    assert.deepEqual((await loadReviewQueue()).notices, []);
    assert.ok(!fs.existsSync(activation.stateFile(workspace)));
  });

  await check("the first skill brings the notice back", async () => {
    writeSkill(workspace, "release", "Ship it.");
    assert.deepEqual((await loadReviewQueue()).notices.map((n) => n.id), ["activation-paused"]);
    fs.rmSync(path.join(workspace, ".claude"), { recursive: true });
  });

  await check("an app's folder or project file that can't be read is named, never taken for none", async () => {
    const projects = path.join(workspace, "content", "projects"), atlas = path.join(projects, "atlas");
    fs.mkdirSync(path.join(atlas, "app"), { recursive: true });
    fs.writeFileSync(path.join(atlas, "project.yaml"), "version: 1\nkey: ATLAS\nname: Atlas\n");
    assert.deepEqual((await loadReviewQueue()).notices.map((n) => n.id), ["activation-paused"]);
    // Taken rights, on every system: the call itself is refused.
    for (const [call, target] of [["readdirSync", projects], ["lstatSync", path.join(atlas, "project.yaml")], ["readFileSync", path.join(atlas, "project.yaml")], ["lstatSync", path.join(atlas, "app")]] as const) {
      const real = fs[call] as (...args: unknown[]) => unknown;
      (fs as unknown as Record<string, unknown>)[call] = (...args: unknown[]) => {
        if (args[0] === target) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
        return real(...args);
      };
      try {
        const queue = await loadReviewQueue();
        assert.ok(queue.unread.some((u) => u.source === "activation" && /can't be read/.test(u.reason)), `${call} ${target}: ${JSON.stringify([queue.notices.map((n) => n.id), queue.unread])}`);
        assert.ok(!queue.notices.some((n) => n.id === "activation-paused"), "a set that can't be read isn't offered");
      } finally {
        (fs as unknown as Record<string, unknown>)[call] = real;
      }
    }
    fs.rmSync(projects, { recursive: true });
  });

  await check("a new lesson that can't be approved is not counted in the steps", async () => {
    const dir = (name: string) => path.join(workspace, "content", "vault", "lessons", name);
    for (const [name, text] of [["broken", "no frontmatter\n"], ["long", `---\nid: long\n---\n${"x".repeat(70_000)}\n`]] as const) {
      fs.mkdirSync(dir(name), { recursive: true });
      fs.writeFileSync(path.join(dir(name), "README.md"), text);
    }
    const preview = lessons.currentSetPreview(workspace);
    assert.deepEqual([preview.notInGit, preview.invalid, preview.tooLarge], [[], ["broken"], ["long"]]);
    for (const name of ["broken", "long"]) fs.rmSync(dir(name), { recursive: true });
  });

  let id = "";
  await check("an accepted lesson is left out of the set, and the two steps that are left are named; no commit is one of them", async () => {
    fs.mkdirSync(path.join(workspace, ".dodd", "lessons"), { recursive: true });
    fs.writeFileSync(path.join(workspace, ".dodd", "lessons", "queue.json"), JSON.stringify({ version: 1, items: [], recurrences: {} }));
    addCandidate(workspace, "c-new", "Quote every path");
    const item = (await loadReviewQueue()).items.find((i) => i.id === "candidate:c-new")!;
    const accept = item.actions.find((a) => a.id === "accept")!;
    const call = accept.call as { path: string; body: object };
    const answer = await candidates(request(call.path, OWNER, call.body));
    const body = (await answer.json()) as { lesson: string; approved: boolean };
    assert.equal(answer.status, 200, JSON.stringify(body));
    assert.equal(body.approved, false);
    id = body.lesson;
    const notice = (await loadReviewQueue()).notices.find((n) => n.id === "lessons-paused")!;
    assert.deepEqual(notice.set.approve, []);
    assert.deepEqual(stepsLeft(notice.kind, notice.set.waiting)?.ids, [id]);
  });

  await check("an agent's request approves neither the set nor the lesson", async () => {
    for (const headers of AGENTS) {
      const a = await set(request("/api/lessons", headers, { action: "approve-current", expected: {}, confirmed: true }));
      assert.equal(a.status, 403, JSON.stringify(headers));
      const digest = lessons.currentLesson(workspace, id).digest;
      const b = await one(request(`/api/lessons/${id}`, headers, { action: "approve", expectedCurrentDigest: digest, expectedApprovedDigest: null, confirmed: true }), { params: Promise.resolve({ id }) });
      assert.equal(b.status, 403, JSON.stringify(headers));
    }
    assert.ok(!fs.existsSync(lessons.activationsFile(workspace)));
  });

  await check("the owner's two approvals give agents the lesson, with nothing committed", async () => {
    // With nothing committed the set is empty, and Review still has to offer it: the first step is its button.
    const offered = (await loadReviewQueue()).notices.find((n) => n.id === "lessons-paused")!.actions[0];
    assert.ok(offered, "the set can be approved although it is empty");
    const first = await set(request("/api/lessons", OWNER, (offered.call as { body: object }).body));
    assert.equal(first.status, 200);
    const item = (await loadReviewQueue()).items.find((i) => i.id === `lesson:${id}`)!;
    assert.ok(item, "the second step is an item under the address the page opens");
    const call = item.actions[0]!.call as { path: string; body: object };
    for (const headers of AGENTS) assert.equal((await one(request(call.path, headers, call.body), { params: Promise.resolve({ id }) })).status, 403);
    assert.equal(lessons.pendingApprovals(workspace).length, 1);
    const second = await one(request(call.path, OWNER, call.body), { params: Promise.resolve({ id }) });
    assert.equal(second.status, 200, JSON.stringify(await second.clone().json()));
    assert.deepEqual(lessons.pendingApprovals(workspace), []);
  });

  console.log(`review first approval: ${passed} checks passed`);
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
