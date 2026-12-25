// @selftest react-server
// Self-test: the old addresses and the count-to-filter links keep working (package J, J14).
// Bookmarks, Slack messages and notes hold these, so each is pinned with its query:
//   - /pulse redirects to System > Jobs and keeps ?job= (a stray ?tab= cannot win);
//   - /library/project-context?project= opens that project's Context tab, for a key in any case, a name or a former key;
//   - /system?tab=activity (v0.50-v0.52) redirects to Activity > Feed (/activity, Q90) with ?days= and ?area=;
//     /system itself and /system?tab=jobs stay on Jobs;
//   - /today, and the ?task= and ?question= of the former start page, lead to the page that has them now;
//   - /work, a name of the menu, opens its first page that the workspace shows;
//   - the Library Health tabs that became pages redirect to them, and an unknown tab stays on Health;
//   - the links that turn a count into a filter build the same address as before (Tasks scope, Inbound tab and filter).
// Run: node --conditions=react-server --import tsx scripts/old-urls.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-old-urls-"));
process.env.DODD_HOME = root;
delete process.env.DODD_WORKSPACE;

type Params = Record<string, string | string[] | undefined>;
type Page = (a: { searchParams: Promise<Params> }) => unknown;

// Next's redirect() throws; the digest names the target.
async function redirectTarget(page: Page, params: Params): Promise<string | null> {
  try {
    await page({ searchParams: Promise.resolve(params) });
  } catch (err) {
    const digest = String((err as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw err;
  }
  return null;
}

let passed = 0;
const failed: string[] = [];
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL ${name}: ${(err as Error).message}`);
  }
}

void (async () => {
  try {
    // Next's bundler gives a server file this part of next/navigation; plain Node would load the browser's.
    registerHooks({ resolve: (name, context, next) => next(name === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : name, context) });
    const pulse = (await import("../app/pulse/page")).default as unknown as Page;
    const { healthTabRedirect, renamedQuery, startRedirect, systemTabRedirect, withoutUnreadFilter } = await import("../lib/old-addresses");
    const { scopeHref } = await import("@dodd/tasks/selectors");
    const { inboundLink } = await import("@dodd/core-lib/inbound-contract");

    await check("/pulse opens System, Jobs, and keeps ?job=", async () => {
      assert.equal(await redirectTarget(pulse, {}), "/system");
      assert.equal(await redirectTarget(pulse, { job: "release-check" }), "/system?job=release-check");
      assert.equal(await redirectTarget(pulse, { jstate: "attention", jq: "notes" }), "/system?status=failing&q=notes", "the former names of its filters, in the same step");
      assert.equal(await redirectTarget(pulse, { job: "a b&c", tab: "activity" }), "/system?job=a+b%26c", "the old URL's own tab wins over a stray ?tab=");
    });
    await check("/system leads its former names to the new ones, and what it knows stays", () => {
      // The page itself is opened with these in e2e/specs/33-jobs-list.spec.mjs.
      const rows: [string, string | null][] = [
        ["", null], ["job=x&status=on&q=notes&source=core&runner=agent", null], ["tab=jobs", ""], ["tab=jobs&job=a+b", "job=a+b"], ["jstate=attention", "status=failing"], ["status=failed&q=notes", "q=notes&status=failing"], ["jstate=on", "status=on"], ["jstate=off&job=x", "job=x&status=off"],
        ["jstate=elsewhere", "status=elsewhere"], ["jrunner=claude", "runner=agent"], ["jrunner=node", "runner=script"], ["jq=notes", "q=notes"], ["jcat=Reports&jgroup=state", "q=Reports"],
        ["jcat=Reports&jq=mail", "q=mail+Reports"], // every word of the search has to stand, as both filters had to
      ];
      for (const [from, to] of rows) assert.equal(renamedQuery("/system", from), to, from);
    });
    await check("/system drops a pack list's filter that nothing under Jobs reads, and only that one", async () => {
      const rows: [string, string[] | null, string | null][] = [
        ["filter=failing", [], ""], ["filter=failing&job=a+b&status=on", [], "job=a+b&status=on"], ["tab=builds&filter=failing", ["mail"], "tab=builds"],
        ["filter=failing", ["mail"], null], ["tab=mail&filter=failing", ["mail", "builds"], null], ["tab=mail&filter=failing", null, null], ["job=x&tab=builds", [], null],
      ];
      for (const [from, sources, to] of rows) assert.equal(withoutUnreadFilter(from, sources), to, `${from} with ${sources}`);
      // The lists that the packs declare: one under Jobs, then on a page of its pack, then a pack that can't be read. The page itself is
      // opened with a filter in e2e/specs/33-jobs-list.spec.mjs.
      const { listsUnderJobs } = await import("../lib/data/lists-under-jobs");
      const { recheckContributions } = await import("../lib/data/contributions");
      const pack = (pages: string) => {
        const file = path.join(root, "packs/fx/modules/fx-builds/dodd.module.yaml");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: [packs/fx/modules]\n");
        fs.writeFileSync(file, `name: fx-builds\ndescription: Builds.\ncontributes:\n  inbound:\n    - { id: builds, label: Builds, reader: rows-file, renderer: provider, page: pulse, cache: builds.json }\n${pages}`);
        recheckContributions();
      };
      try {
        assert.deepEqual(listsUnderJobs(), [], "no pack at all");
        pack("");
        assert.deepEqual(listsUnderJobs(), ["builds"]);
        pack("  pages:\n    - { id: builds, label: Builds, sources: [builds], order: 1 }\n");
        assert.deepEqual(listsUnderJobs(), [], "the list is on the pack's page");
        // Nobody knows, so the filter stays: a declaration, the workspace's settings and a module's folder that can't be read.
        pack("  pages: [\n");
        assert.equal(listsUnderJobs(), null);
        pack("");
        fs.writeFileSync(path.join(root, "dodd.config.yaml"), "moduleRoots: [\n");
        recheckContributions();
        assert.equal(listsUnderJobs(), null, "damaged settings");
        pack("");
        const { accessSync } = fs;
        fs.accessSync = (file, mode) => {
          if (String(file).includes("fx-builds")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
          accessSync(file, mode);
        };
        syncBuiltinESMExports();
        try {
          assert.equal(listsUnderJobs(), null, "a shut module");
        } finally {
          fs.accessSync = accessSync;
          syncBuiltinESMExports();
        }
        assert.deepEqual(listsUnderJobs(), ["builds"]);
      } finally {
        for (const made of ["packs", "dodd.config.yaml"]) fs.rmSync(path.join(root, made), { recursive: true, force: true });
      }
    });
    await check("/system?tab=activity opens Activity > Feed and keeps ?days= and ?area=", async () => {
      assert.equal(systemTabRedirect({ tab: "activity" }), "/activity");
      assert.equal(systemTabRedirect({ tab: "activity", days: "30", area: "task" }), "/activity?days=30&area=task");
      assert.equal(systemTabRedirect({ tab: "activity", job: "x" }), "/activity", "only the feed's own parameters carry over");
      assert.equal(systemTabRedirect({}), null, "/system stays on Jobs");
      assert.equal(systemTabRedirect({ tab: "jobs", job: "x" }), null, "/pulse's target stays on Jobs");
    });
    await check("a task and a question that the former start page opened lead to their own page, and /today to the start page", async () => {
      assert.equal(startRedirect({ task: "T-1" }), "/tasks?task=T-1");
      assert.equal(startRedirect({ task: ["T-1", "T-2"], question: "Q-1" }), "/tasks?task=T-1");
      assert.equal(startRedirect({ question: "Q 1&x" }), "/review?item=question:Q%201%26x");
      assert.equal(startRedirect({ view: "x" }), null, "the start page itself stays");
      const { GET } = await import("../app/today/route");
      const to = (query: string) => GET(new Request(`http://localhost/today${query}`)).headers.get("location");
      assert.deepEqual([to(""), to("?task=T-1")], ["/", "/?task=T-1"]);
    });
    await check("/work opens the first page of Work that the workspace shows", async () => {
      const { GET } = await import("../app/work/route");
      const to = (query: string) => { const r = GET(new Request(`http://localhost/work${query}`)); return [r.status, r.headers.get("location")]; };
      assert.deepEqual([to(""), to("?q=a%20b")], [[307, "/tasks"], [307, "/tasks?q=a%20b"]]);
      const settings = path.join(root, "dodd.config.yaml");
      fs.writeFileSync(settings, "display:\n  pages: [roadmaps]\n");
      try {
        assert.deepEqual(to(""), [307, "/missions"]);
      } finally {
        fs.rmSync(settings);
      }
    });
    await check("the Library Health tabs that became pages still redirect", () => {
      assert.equal(healthTabRedirect("next"), "/tasks");
      assert.equal(healthTabRedirect("knowledge"), "/library/health#health-knowledge");
      assert.equal(healthTabRedirect("install"), "/system?tab=versions");
      assert.equal(healthTabRedirect(["next", "knowledge"]), "/tasks", "a repeated ?tab= uses the first");
      assert.equal(healthTabRedirect("constructor"), null, "an inherited property name is not a tab");
      assert.equal(healthTabRedirect("unknown"), null, "an unknown tab stays on Health");
      assert.equal(healthTabRedirect(undefined), null);
    });
    await check("a rebuilt page's old parameters have their new names, once", () => {
      const rows: [Parameters<typeof renamedQuery>[0], string, string | null][] = [
        ["/sessions", "id=s-1&view=untracked", "session=claude-code%3As-1"],
        ["/sessions", "session=codex:s-1&project=ATLAS", null],
        ["/activity", "days=30&area=decision", "since=30d&type=review"],
        ["/activity", "since=24h&type=task", null],
        ["/inbound", "tab=github&filter=review", "filter=review&source=github"],
        ["/library/lessons", "tab=recurring&suggested=1", "status=recurring"],
        ["/library/lessons", "tab=lessons&lesson=x", "lesson=x"],
        ["/system", "tab=jobs&job=x", "job=x"],
        ["/system", "tab=versions&pack=notes", null],
        ["/system", "jstate=attention&jrunner=claude&jq=a+b&jcat=x", "status=failing&runner=agent&q=a+b+x"],
        ["/system", "jstate=elsewhere&status=off", "status=off"],
        ["/projects/[key]", "tab=configuration", "tab=settings"],
        ["/projects/[key]", "tab=access", "tab=settings"],
        ["/projects/[key]", "tab=weekly&task=T-1", null],
        // What is left of /library/project-context once its row has brought the new names.
        ["/projects/[key]", "project=ATLAS&sourceId=s1&q=retry&view=raw&tab=context&item=s1", "q=retry&view=raw&item=s1&tab=context"],
        ["/activity", "area=constructor", "type=constructor"],
      ];
      for (const [page, from, to] of rows) {
        assert.equal(renamedQuery(page, from), to, `${page}?${from}`);
        if (to) assert.equal(renamedQuery(page, to), null, `${page}?${to} is renamed again`);
      }
    });
    await check("/library/project-context opens the Context tab of the project that 0.65.0 found under that word", async () => {
      const put = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
      };
      put("content/projects/atlas/project.yaml", "version: 1\nkey: ATLAS\nname: Atlas Platform\naliases: [ORBIT]\n");
      put("content/tasks/settings.yaml", "projects:\n  - { key: BCN, name: Beacon }\n  - { key: CMT, name: Comet }\n");
      put("project-context.yaml", "version: 1\nprojects:\n  BCN: { aliases: [twin, lamp] }\n  CMT: { aliases: [twin] }\n");
      const { GET } = await import("../app/library/project-context/route");
      const to = (query: string) => GET(new Request(`http://localhost/library/project-context${query}`)).headers.get("location");
      const atlas = "/projects/ATLAS?tab=context";
      for (const asked of ["ATLAS", "atlas", "%20Atlas%20platform", "ORBIT", "orbit"]) assert.equal(to(`?project=${asked}`), atlas, asked);
      for (const asked of ["beacon", "lamp"]) assert.equal(to(`?project=${asked}`), "/projects/BCN?tab=context", `${asked}: a project that only the task settings carry`);
      assert.equal(to("?project=orbit&q=pay&word=1&sourceId=s1&view=raw&all=1"), "/projects/ATLAS?q=pay&word=1&view=raw&all=1&tab=context&item=s1");
      assert.equal(to(""), "/projects");
      assert.equal(to("?project="), "/projects");
      for (const asked of [".", "..", "%2e%2E", "%20..%20"]) assert.equal(to(`?project=${asked}&question=Q-1`), "/projects", `"${asked}" is no name`);
      // The project's page says which one it did not find.
      assert.equal(to("?project=Nowhere"), "/projects/Nowhere?tab=context");
      assert.equal(to("?project=a%2Fb%3Fc"), "/projects/a%2Fb%3Fc?tab=context", "what was asked stays one part of the address");
      assert.equal(to("?project=twin"), "/projects/twin?tab=context", "two go by this word, so neither is picked");
      // Where the lookup itself fails, a key in any case still opens its page, which says what can't be read.
      put("project-context.yaml", "version: [\n");
      assert.equal(to("?project=atlas"), atlas);
    });
    await check("a count's link opens the filter it counted", () => {
      assert.equal(scopeHref("open"), "/tasks?view=list&scope=open");
      assert.equal(scopeHref("overdue", { project: "CSA" }), "/tasks?view=list&scope=overdue&project=CSA");
      assert.equal(scopeHref("open", { unfiled: true }), "/tasks?view=list&scope=open&unfiled=1");
      assert.equal(inboundLink({ tab: "github" }), "/inbound?tab=github");
      assert.equal(inboundLink({ tab: "github", filter: "review" }), "/inbound?tab=github&filter=review");
      assert.equal(inboundLink(), "/inbound");
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  console.log(`\nold urls: ${passed} passed, ${failed.length} failed`);
  if (failed.length) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
