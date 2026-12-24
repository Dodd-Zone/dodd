// @selftest react-server
// Self-test: the addresses that Review's former pages had (/review/lessons, /review/updates, /review/activation), in a made-up
// workspace, each in the exact form that a tool prints or an older message holds:
//   - `lessons.mjs approve`, `activation.mjs approve` and `request-restore`, the MCP tools, the worktree pack and 0.65.0's own links
//     lead to the same item in Review, whether it waits or was decided;
//   - what was decided opens its own entry in History: the last decision or the revision that the address names, and the entry of the whole
//     set for what was only approved with it;
//   - the project of an update is found by its key in any case, its name or a former key;
//   - a group of files that waits twice (changed, and a restore requested) is told apart, also where the address names the group alone;
//   - an approval asks for the same thing from an old address, from the new one and through the API, and what was refused stays
//     refused: without the browser's own click, with other digests, and a second time. Following an address writes nothing;
//   - the tool hook refuses a browser tool on the old addresses, on the new ones and on the API.
// Temp workspace only; nothing opens a browser.
//
//   node --conditions=react-server --import tsx scripts/review-old-addresses.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { step, type Rule } from "./lib/redirect-step";

const workspace = fs.mkdtempSync(path.join(tmpdir(), "dodd-old-review-"));
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0", DODD_NO_BROWSER: "1" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_STAGING", "DODD_WORKSPACE"]) delete process.env[key];

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CORE = path.join(APP, "..", "..");
const HOST = "127.0.0.1:38472";
const CLICK = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };

const at = (rel: string) => path.join(workspace, rel);
const read = (rel: string) => fs.readFileSync(at(rel), "utf8");
const put = (rel: string, text: string | object) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), typeof text === "string" ? text : JSON.stringify(text, null, 1));
};
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
/** Every file of the workspace with its text, without the parse cache of the lessons, which reading may write. */
const files = () => new Map(fs.readdirSync(workspace, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))
  .filter((f) => !f.includes(`${path.sep}cache${path.sep}`)).map((f) => [path.relative(workspace, f).replaceAll("\\", "/"), fs.readFileSync(f, "base64")]));

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  // ---- the workspace: one item of each kind that waits, and one that was decided
  put("dodd.config.yaml", "{}\n");
  put("content/tasks/settings.yaml", "projects:\n  - {key: AA, name: Atlas}\n");
  const lessonFile = (id: string, extra = "") => put(`content/vault/lessons/${id}/README.md`, `---\ntype: lesson\nid: ${id}\ntitle: Title ${id}\nsummary: Summary for ${id}.\ncategory: action\nstatus: active\nseverity: medium\ntriggers:\n  tools: ["^Bash$"]\ncreated: 2026-10-01\nlast_verified: 2026-10-23\n${extra}---\n\nBody.\n`);
  for (const id of ["alpha", "beta"]) lessonFile(id);
  const lessons = await import("@dodd/lessons");
  lessons.createBaseline(workspace, (id: string) => read(`content/vault/lessons/${id}/README.md`));
  lessonFile("beta", "always: true\n");

  put("project-context.yaml", { version: 1, sources: ["open", "done"].map((id) => ({ id, path: `projects/aa/${id}.md`, owner: "AA" })), projects: { AA: { aliases: ["oldatlas"] } }, discover: { frontmatter: false } });
  for (const id of ["open", "done"]) put(`content/projects/aa/${id}.md`, "# Notes\nOriginal.\n");
  const context = (await import("@dodd/project-context")).createProjectContextService({ workspaceRoot: workspace });
  const propose = (sourceId: string) => context.proposeUpdate({ project: "AA", sourceId, expectedDigest: hash("# Notes\nOriginal.\n"), text: "# Notes\nOriginal.\n- Added.\n", reason: `Record ${sourceId}` });
  const open = propose("open"), done = propose("done");
  context.applyUpdate({ project: "AA", proposalId: done.id, reviewedDigest: done.nextDigest, confirmed: true });

  const activation = await import("@dodd/activation");
  const skill = (name: string, text: string) => put(`.claude/skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: Use it.\n---\n\n${text}\n`);
  const group = (name: string) => `skill:claude/${name}`;
  const pending = (name: string, state?: string) => activation.pendingGroups(workspace).groups.find((g) => g.group === group(name) && (!state || g.state === state))!;
  const approve = (name: string) => activation.approveGroup(workspace, { group: group(name), expectedCurrentDigest: pending(name).current!.digest, expectedApprovedDigest: pending(name).approved!.effectiveDigest });
  for (const name of ["changed", "restored", "both", "settled", "kept", "back"]) skill(name, "First.");
  activation.approveCurrentGroups(workspace, { expected: Object.fromEntries(activation.currentSetPreview(workspace).approve.map((g) => [g.group, g.digest])) });
  for (const name of ["changed", "restored", "both", "settled", "back"]) skill(name, "Second.");
  for (const name of ["restored", "both", "settled", "back"]) approve(name);
  // Back to its first text by an approved restore, revision 3, and nothing of it waits.
  activation.requestRestore(workspace, { group: group("back"), toRevision: 1 });
  const asked = pending("back", "restore");
  activation.approveRestore(workspace, { group: group("back"), toRevision: 1, expectedApprovedDigest: asked.approved!.digest, expectedTargetDigest: asked.restore!.targetDigest! });
  skill("back", "First.");
  for (const name of ["restored", "both"]) activation.requestRestore(workspace, { group: group(name), toRevision: 1 });
  skill("both", "Third.");
  assert.deepEqual(activation.pendingGroups(workspace).groups.map((g) => `${g.group}|${g.state}`).sort(), [`${group("both")}|change`, `${group("both")}|restore`, `${group("changed")}|change`, `${group("restored")}|restore`]);

  // ---- following an address, as the browser does: the table, the route, then the page's own "renamed" step
  // As Next does: in the server's React, next/navigation is the server's too.
  registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
  const rules = ((await import("../lib/redirects.mjs")) as unknown as { activeRedirects: () => Rule[] }).activeRedirects();
  const routes: Record<string, (req: Request) => Response> = { "/review/activation": (await import("../app/review/activation/route")).GET, "/review/updates": (await import("../app/review/updates/route")).GET };
  const { currentReviewId } = await import("../lib/review-queue");
  const { historyHref, renamedItem } = await import("../lib/pages/review-links");
  const { loadDecidedItem, receiptHref, sharedHref } = await import("../lib/pages/review-history");
  const { loadReviewItem } = await import("../lib/data/review-item");
  const { loadReviewQueue } = await import("../lib/data/review-queue");
  const follow = (address: string): URL => {
    let url = new URL(address, `http://${HOST}`);
    for (let n = 0; n < 4; n += 1) {
      let to = step(rules, url.pathname + url.search);
      if (!to && routes[url.pathname]) {
        const answer = routes[url.pathname]!(new Request(url));
        assert.equal(answer.status, 307, address);
        to = answer.headers.get("location");
      }
      if (!to && url.pathname === "/review") to = receiptHref(url.searchParams) ?? sharedHref(url.searchParams) ?? renamedItem(url.searchParams);
      if (!to) return url;
      assert.match(to, /^\/(?!\/)/, `${address}: ${to} stays on this dashboard`);
      url = new URL(to, url);
    }
    throw new Error(`${address} goes round in circles`);
  };
  /** The item an address of Review names, by the query or by its own page. */
  const itemOf = (address: string) => {
    const url = follow(address), own = /^\/review\/([^/]+)\/(.+)$/.exec(url.pathname);
    return own ? currentReviewId(`${own[1]}:${decodeURIComponent(own[2])}`) : url.searchParams.get("item");
  };
  const view = async (id: string) => loadReviewItem(id);
  const tool = (script: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [path.join(CORE, "ops", "scripts", script), ...args, "--ws", workspace], { encoding: "utf8", env: process.env });
    const link = /\/review\/\S+$/m.exec(r.stdout)?.[0];
    assert.ok(link, `${script} ${args.join(" ")} prints an address: ${r.stdout}${r.stderr}`);
    return link;
  };
  const old = (page: string, query: Record<string, string>) => `/review/${page}?${new URLSearchParams(query)}`;

  await check("the address that a tool prints leads to the item that waits", async () => {
    const printed: [string, string][] = [
      [tool("lessons.mjs", "approve", "beta", "--print"), "lesson:beta"],
      [tool("activation.mjs", "approve", group("changed"), "--print"), `activation:${group("changed")}`],
      // It names the group alone, and only its restore waits.
      [tool("activation.mjs", "approve", group("restored"), "--print"), `activation:${group("restored")}|restore`],
    ];
    for (const [link, id] of printed) {
      assert.equal(itemOf(link), id, link);
      assert.equal((await view(id)).status, "waiting", link);
    }
    // The MCP tools say this form; a proposal of a project app gives the address of the item itself.
    const { reviewLink } = await import("../../../packages/project-context/src/actions");
    for (const link of [`/review/updates?project=AA&proposalId=${open.id}`, `/library/project-context/updates?project=AA&proposalId=${open.id}`, reviewLink("AA", open.id)]) assert.equal(itemOf(link), `update:AA/${open.id}`, link);
    assert.equal((await view(`update:AA/${open.id}`)).status, "waiting");
  });

  await check("an address without an item leads to its kind, and what the old page had done to the History", () => {
    const to = (address: string) => { const u = follow(address); return u.pathname + u.search; };
    assert.equal(to(tool("lessons.mjs", "approve", "--print")), "/review?kind=lesson");
    assert.equal(to("/library/lessons?tab=pending"), "/review?tab=pending&kind=lesson", "an unknown tab is the first one");
    assert.equal(to("/review/updates"), "/review?kind=update");
    // The worktree pack, the hooks and `activation.mjs approve` without a group.
    assert.equal(to(tool("activation.mjs", "approve", "--print")), "/review?kind=activation");
    assert.equal(to("/review/activation?approved=set"), "/review?tab=history");
    assert.equal(to(old("activation", { approved: group("settled"), revision: "2", already: "1" })), `/review?${new URLSearchParams({ tab: "history", item: `activation:${group("settled")}` })}`);
    assert.equal(to("/review/activation?q=port&project=AA&kind=skill"), "/review?q=port&project=AA&kind=activation", "the rest of the query goes along");
  });

  await check("the forms of 0.65.0's own links: the state behind the group, or beside it", async () => {
    const both = group("both");
    const rows: [string, string][] = [
      [old("activation", { group: `${both}|change` }), `activation:${both}`],
      [old("activation", { group: `${both}|restore` }), `activation:${both}|restore`],
      [old("activation", { group: both, state: "restore" }), `activation:${both}|restore`],
      [old("activation", { group: both }), `activation:${pending("both").state === "restore" ? `${both}|restore` : both}`],
      // A state that is no longer the row's own still finds what waits of the group.
      [old("activation", { group: `${group("changed")}|new` }), `activation:${group("changed")}`],
      [old("activation", { group: `${group("restored")}|change` }), `activation:${group("restored")}|restore`],
    ];
    for (const [link, id] of rows) {
      assert.equal(itemOf(link), id, link);
      assert.equal((await view(id)).status, "waiting", link);
    }
  });

  await check("what was decided is told as decided, and an address that means nothing is not found", async () => {
    for (const [link, id] of [
      [`/review/updates?project=AA&proposalId=${done.id}`, `update:AA/${done.id}`],
      ["/review/lessons?lesson=alpha", "lesson:alpha"],
      [old("activation", { group: group("settled") }), `activation:${group("settled")}`],
    ]) {
      assert.equal(itemOf(link), id, link);
      assert.equal((await view(id)).status, "decided", link);
    }
    for (const link of ["/review/lessons?lesson=nope", "/review/updates?project=AA&proposalId=nope", old("activation", { group: "skill:claude/nope" }), old("activation", { group: "../../x" })]) {
      const id = itemOf(link)!;
      assert.equal((await view(id)).status, "unknown", link);
    }
  });

  await check("what was decided opens its entry in History, from the address itself or from the panel's link", async () => {
    /** The entry that somebody ends at. */
    const entry = async (address: string) => {
      let url = follow(address);
      if (url.searchParams.get("tab") !== "history") {
        assert.equal((await view(url.searchParams.get("item")!)).status, "decided", address);
        url = follow(historyHref(url.searchParams.get("item")!)); // "Open in History"
      }
      const found = await loadDecidedItem(url.searchParams.get("item")!);
      return "row" in found ? found.row.detail : found;
    };
    const back = group("back"), set = "The first approval on this computer";
    for (const [address, detail] of [
      [old("activation", { approved: back, revision: "3" }), "Restored as revision 3"],
      [old("activation", { approved: back, revision: "2" }), "Revision 2 approved"],
      [old("activation", { approved: back }), "Restored as revision 3"],
      [old("activation", { group: back }), "Restored as revision 3"],
      [old("activation", { group: `${back}|restore` }), "Restored as revision 3"],
      [old("activation", { group: group("settled") }), "Revision 2 approved"],
      // Decided once, and since then its restore waits: the address says the approval.
      [old("activation", { approved: group("restored"), revision: "2" }), "Revision 2 approved"],
      // Approved only with the whole set.
      [old("activation", { group: group("kept") }), set],
      [old("activation", { approved: group("kept"), revision: "1", already: "1" }), set],
      ["/review/lessons?lesson=alpha", set],
      [`/review/updates?project=AA&proposalId=${done.id}`, "projects/aa/done.md"],
    ] as const) assert.equal(await entry(address), detail, address);
    // The panel of a decided item names the item alone, whatever led there.
    assert.equal(sharedHref(new URLSearchParams({ tab: "history", item: `activation:${group("kept")}` })), historyHref("activation:activation-paused"));
    for (const item of [`activation:${back}`, "lesson:nope", "activation:activation-paused"]) assert.equal(sharedHref(new URLSearchParams({ tab: "history", item })), null, item);
  });

  await check("an update is found by its project's key in any case, its name or a former key, waiting or decided", async () => {
    for (const page of ["/review/updates", "/library/project-context/updates"]) {
      for (const word of ["AA", "aa", "Atlas", "atlas", "oldatlas", " AA "]) {
        for (const [update, status] of [[open, "waiting"], [done, "decided"]] as const) {
          const address = `${page}?${new URLSearchParams({ project: word, proposalId: update.id, mode: "workstation" })}`, url = follow(address);
          assert.equal(`${url.pathname}${url.search}`, `/review?${new URLSearchParams({ project: "AA", kind: "update", item: `update:AA/${update.id}` })}`, address);
          assert.equal((await view(url.searchParams.get("item")!)).status, status, address);
        }
      }
      assert.equal(follow(`${page}?project=atlas`).search, "?project=AA&kind=update");
    }
    // Its project was renamed since: the update is listed under the key it was stored with.
    const settings = read("content/tasks/settings.yaml"), registry = read("project-context.yaml");
    put("content/tasks/settings.yaml", "projects:\n  - {key: AB, name: Atlas}\n");
    put("project-context.yaml", { ...JSON.parse(registry), sources: [], projects: { AB: { aliases: ["AA"] } } });
    const id = itemOf(`/review/updates?project=AA&proposalId=${done.id}`)!;
    assert.deepEqual([id, (await view(id)).status], [`update:AA/${done.id}`, "decided"]);
    put("content/tasks/settings.yaml", settings);
    put("project-context.yaml", registry);
  });

  await check("where the approvals can't be read, the address still names the item it says", () => {
    const state = activation.stateFile(workspace), kept = fs.readFileSync(state);
    fs.writeFileSync(state, "{");
    assert.equal(itemOf(old("activation", { group: `${group("both")}|restore` })), `activation:${group("both")}|restore`);
    assert.equal(itemOf(old("activation", { group: group("changed") })), `activation:${group("changed")}`);
    assert.equal(itemOf(old("activation", { approved: group("back"), revision: "3" })), `activation:${group("back")}`);
    fs.writeFileSync(state, kept);
  });

  type Call = { path: string; body: Record<string, unknown> };
  const post = async ({ path: where, body }: Call, headers: Record<string, string>) => {
    const own = /^\/api\/lessons\/(.+)$/.exec(where), dir = own ? "../app/api/lessons/[id]/route" : `../app${where}/route`;
    const { POST } = (await import(dir)) as { POST: (req: Request, at: { params: Promise<{ id: string }> }) => Promise<Response> };
    const r = await POST(new Request(`http://${HOST}${where}`, { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id: own?.[1] ?? "" }) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  await check("an approval asks for the same from each address and through the API, and is refused as before", async () => {
    const cases: { links: string[]; id: string; action: string; other: Record<string, unknown> }[] = [
      { id: "lesson:beta", action: "approve", links: ["/review/lessons?lesson=beta", "/review?kind=lesson&item=lesson:beta", "/review/lesson/beta"], other: { expectedCurrentDigest: hash("other") } },
      { id: `update:AA/${open.id}`, action: "apply", links: [`/review/updates?project=AA&proposalId=${open.id}`, `/review?item=update:AA/${open.id}`, `/review?item=update:AA:${open.id}`, `/review/update/AA/${open.id}`], other: { reviewedDigest: hash("other") } },
      { id: `activation:${group("changed")}`, action: "approve", links: [old("activation", { group: group("changed") }), `/review?item=activation:${group("changed")}:change`, `/review/activation/${encodeURIComponent(group("changed"))}`], other: { expectedCurrentDigest: hash("other") } },
      { id: `activation:${group("restored")}|restore`, action: "approve-restore", links: [old("activation", { group: `${group("restored")}|restore` }), `/review?item=activation:${encodeURIComponent(`${group("restored")}|restore`)}`], other: { expectedTargetDigest: hash("other") } },
    ];
    const NOT_THE_PAGE: Record<string, string>[] = [
      { host: HOST, "content-type": "application/json" },
      { ...CLICK, "sec-fetch-site": "cross-site" },
      { ...CLICK, origin: "http://example.test" },
      { ...CLICK, origin: "null" },
    ];
    const listed = await loadReviewQueue();
    for (const { links, id, action, other } of cases) {
      const calls: Call[] = [];
      const before = files();
      for (const link of links) {
        assert.equal(itemOf(link), id, link);
        const shown = await view(itemOf(link)!);
        assert.ok(shown.status === "waiting", `${link}: ${shown.status}`);
        calls.push(shown.item.actions.map((a) => a.call).find((c): c is Call => "body" in c && c.body.action === action)!);
      }
      calls.push(listed.items.find((i) => i.id === id)!.actions.map((a) => a.call).find((c): c is Call => "body" in c && c.body.action === action)!);
      for (const call of calls) assert.deepEqual(call, calls[0], `${id}: one request, whichever way it was opened`);
      for (const headers of NOT_THE_PAGE) {
        for (const referer of [undefined, ...links]) {
          const r = await post(calls[0], referer ? { ...headers, referer: `http://${HOST}${referer}` } : headers);
          assert.equal(r.status, 403, `${id}: only the page's own click`);
        }
      }
      const stale = await post({ ...calls[0], body: { ...calls[0].body, ...other } }, CLICK);
      assert.equal(stale.status, 409, `${id}: another version than the one shown: ${JSON.stringify(stale.body)}`);
      const { confirmed, ...unconfirmed } = calls[0].body;
      if (confirmed !== undefined) assert.equal((await post({ ...calls[0], body: unconfirmed }, CLICK)).status, 400, `${id}: without its confirmation`);
      assert.deepEqual([...files()].filter(([f, text]) => before.get(f) !== text), [], `${id}: nothing of this wrote a file`);

      const taken = await post(calls[0], CLICK);
      assert.equal(taken.status, 200, `${id}: ${JSON.stringify(taken.body)}`);
      assert.equal((await view(id)).status, "decided", `${id} after the decision`);
      if (id.endsWith("|restore")) continue;
      for (const link of links) assert.equal(itemOf(link), id, `${link} after the decision`);
    }
    // The working files still hold the later text, so the group waits again, as changed: its old address leads there.
    const again = itemOf(old("activation", { group: `${group("restored")}|restore` }))!;
    assert.deepEqual([again, (await view(again)).status], [`activation:${group("restored")}`, "waiting"]);
  });

  await check("the tool hook refuses a browser tool on the old addresses, the new ones and the API", () => {
    const decide = (tool_name: string, tool_input: object) => {
      const r = spawnSync(process.execPath, [path.join(CORE, "plugins", "dodd", "hooks", "lessons-hook.mjs"), "tool"], {
        input: JSON.stringify({ session_id: "old-addresses", cwd: workspace, tool_name, tool_input }), encoding: "utf8", timeout: 15000,
        env: { ...process.env, DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0" },
      });
      return r.stdout ? (JSON.parse(r.stdout) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision : undefined;
    };
    const go = (address: string) => decide("mcp__plugin_playwright_playwright__browser_navigate", { url: `http://localhost:38472${address}` });
    const addresses = ["/review/lessons?lesson=beta", `/review/updates?project=AA&proposalId=${open.id}`, old("activation", { group: group("changed") })];
    for (const address of [...addresses, ...addresses.map((a) => { const u = follow(a); return u.pathname + u.search; }), "/api/lessons", "/api/knowledge-updates", "/api/activation"]) assert.equal(go(address), "deny", address);
    assert.equal(go("/tasks"), undefined, "another page is free");
  });

  console.log(`\nreview old addresses selftest: ${passed} passed`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  (await import("../lib/content-watch")).closeContentWatchers();
  (await import("../lib/jobs")).getJobsService().close();
  fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
