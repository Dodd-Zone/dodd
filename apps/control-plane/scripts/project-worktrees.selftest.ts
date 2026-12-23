// @selftest react-server
// Self-test: the worktrees of one project (lib/project-worktrees.ts and lib/data/project-worktrees.ts), on a made-up
// workspace with a made-up pack whose provider answers from a file. "Not allowed" is made in a child process with
// ops/scripts/lib/fault-preload.mjs.
// Run: node --conditions=react-server --import tsx scripts/project-worktrees.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const child = process.env.WORKTREES_TEST_CHILD;
const root = child ?? fs.mkdtempSync(path.join(os.tmpdir(), "dodd-project-worktrees-"));
process.env.DODD_HOME = root;
delete process.env.DODD_WORKSPACE;

const at = (...parts: string[]) => path.join(root, ...parts);
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true });
  fs.writeFileSync(at(file), text);
};
const CONFIG = "dodd.config.yaml";
const SCAN = "scan.json";
const SETTINGS = "content/tasks/settings.yaml";
const MANIFEST = "content/projects/beta/project.yaml";
const TASK = "content/tasks/T-0001-first.md";
const session = (name: string) => `.dodd/presence/${name}.json`;

// What the made-up pack does with its scan file, as a real one must: only a missing file is "no scan yet".
const PROVIDER = `
const fs = require("node:fs"), path = require("node:path");
exports.version = 1;
exports.createDashboardProvider = ({ workspace }) => {
  const result = () => {
    let given;
    try {
      given = JSON.parse(fs.readFileSync(path.join(workspace, "scan.json"), "utf8"));
    } catch (e) {
      const unread = e.code === "ENOENT" ? [] : [e.code ? "The scan file could not be opened." : "The scan file is damaged."];
      return { rows: [], cached: true, error: "No scan yet.", worktreeFacts: { unread } };
    }
    if (given.throws) throw new Error("boom in " + workspace);
    return given;
  };
  return { readSource: async () => result(), cachedSource: () => result() };
};
`;

const fact = (branch: string, more: Record<string, unknown> = {}) => ({
  repo: "app", project: "AA", branch, path: `/made-up/wt/${branch}`, changed: 0, unpushed: 0, merged: false, removable: false,
  missing: false, task: null, session: null, changedAt: null, ...more,
});
const row = (worktree: ReturnType<typeof fact> | Record<string, unknown>, i: number) => ({ key: `row-${i}`, type: "worktree", worktree });
const scan = (facts: Record<string, unknown>[], more: Record<string, unknown> = {}) =>
  JSON.stringify({ rows: facts.map(row), cached: true, fetchedAt: "2026-12-20T10:00:00.000Z", stale: false, worktreeFacts: { unread: [] }, ...more });

const now = new Date().toISOString();
const dayOld = new Date(Date.now() - 26 * 3_600_000).toISOString();
const presence = (name: string, more: Record<string, unknown>) =>
  put(session(name), JSON.stringify({ session: name, harness: "claude-code", lastSeen: now, lastEvent: "tool", ...more }));

const FACTS = [
  fact("in-use", { session: "session-maker", task: "T-0001", changedAt: "2026-12-10T10:00:00.000Z" }),
  fact("changed", { changed: 2, changedAt: "2026-12-11T10:00:00.000Z" }),
  fact("by-alias", { project: "old-alpha", changedAt: "2026-12-19T10:00:00.000Z", task: "AA-2" }),
  fact("by-name", { project: "Alpha", session: "session-idle" }),
  fact("merged", { merged: true, removable: true, changedAt: "2026-12-20T09:00:00.000Z", session: "session-old" }),
  fact("pushed-from", {}),
  fact("made-by", { session: "session-root" }),
  fact("unlisted-repo", { repo: "elsewhere", project: null }),
  fact("unknown-project", { project: "nobody" }),
  fact("beta-one", { repo: "other", project: "BB" }),
];

const fixture = () => {
  put(CONFIG, "moduleRoots:\n  - ./pack/modules\n");
  put("pack/package.json", JSON.stringify({ name: "made-up-pack", version: "1.0.0" }));
  put("pack/provider.cjs", PROVIDER);
  put("pack/modules/trees/dodd.module.yaml", [
    "name: trees", "description: A made-up register.", "dashboardProvider: { version: 1, entry: ../../provider.cjs }",
    "contributes:", "  inbound:", "    - { id: worktrees, label: Made-up scan, reader: provider, renderer: provider }",
    "  pages:", "    - { id: trees, label: Register, sources: [worktrees] }", "",
  ].join("\n"));
  put(SETTINGS, "projects:\n  - { key: AA, name: Alpha, aliases: [old-alpha] }\n  - { key: CC, name: Gamma }\ndefaultProject: AA\n");
  put(MANIFEST, "version: 1\nkey: BB\nname: Beta\n");
  put(TASK, "---\nid: T-0001\ntitle: First task\nstatus: todo\nowner: me\nproject: AA\ncreated: 2026-12-01T10:00:00.000Z\nupdated: 2026-12-01T10:00:00.000Z\n---\n");
  put("content/tasks/T-0002-second.md", "---\nid: T-0002\nkey: AA-2\ntitle: Second task\nstatus: todo\nowner: me\nproject: AA\ncreated: 2026-12-01T10:00:00.000Z\nupdated: 2026-12-01T10:00:00.000Z\n---\n");
  put(SCAN, scan(FACTS));
  presence("session-user", { worktree: "/made-up/wt/in-use" });
  presence("session-push", { worktree: "/made-up/workspace", targets: [{ worktree: "/made-up/wt/pushed-from" }] });
  presence("session-root", { worktree: "/made-up/workspace" });
  presence("session-idle", { worktree: "/made-up/workspace", lastEvent: "stop" });
  presence("session-old", { worktree: "/made-up/wt/merged", lastSeen: dayOld });
};

void (async () => {
  const { loadProjectWorktrees } = await import("../lib/data/project-worktrees");
  const load = (key: string, limit = 100) => {
    const answer = loadProjectWorktrees(key, limit);
    assert(answer, `project ${key}`);
    return answer;
  };
  if (child) {
    console.log(JSON.stringify(load("AA")));
    return;
  }
  const { recheckContributions } = await import("../lib/data/contributions");
  const { worktreeFact } = await import("../lib/project-worktrees");
  const { GET } = await import("../app/api/projects/[key]/worktrees/route");
  let passed = 0;
  const test = async (name: string, run: () => void | Promise<void>) => {
    await run();
    passed++;
    console.log(`ok: ${name}`);
  };
  const branches = (key: string) => load(key).rows.map((r) => r.branch);
  const reasons = (answer: ReturnType<typeof load>) => answer.unread.map((u) => `${u.source}: ${u.reason}`);
  const noPath = (answer: ReturnType<typeof load>) => {
    const text = JSON.stringify(answer.unread);
    assert(!text.includes(path.basename(root)) && !/[\\/]/.test(text), `no path in ${text}`);
  };

  try {
    fixture();
    await test("a project's own rows: by key, name and alias; an unknown or unlisted one belongs to none", () => {
      const answer = load("AA");
      assert.equal(answer.state, "ok");
      assert.equal(answer.total, 7);
      assert.deepEqual(answer.unread, []);
      assert.deepEqual([...branches("AA")].sort(), ["by-alias", "by-name", "changed", "in-use", "made-by", "merged", "pushed-from"]);
      assert.deepEqual(branches("BB"), ["beta-one"]);
      assert.deepEqual(load("CC"), { ...load("CC"), state: "ok", rows: [], total: 0, unread: [] });
      assert.equal(answer.scannedAt, "2026-12-20T10:00:00.000Z");
      assert.equal(answer.stale, false);
      assert.match(answer.more?.href ?? "", /^\/packs\/[a-z0-9-]+\/trees$/);
    });
    await test("who uses it: only a session that works now; a stopped one and a day-old record are nobody", () => {
      const user = Object.fromEntries(load("AA").rows.map((r) => [r.branch, r.usedBy?.session ?? null]));
      assert.deepEqual(user, { "in-use": "session-user", "pushed-from": "session-push", "made-by": "session-root", changed: null, "by-alias": null, "by-name": null, merged: null });
      const used = load("AA").rows.find((r) => r.branch === "in-use")!.usedBy!;
      assert.deepEqual(used, { session: "session-user", where: "claude-code", href: "/sessions?session=claude-code:session-user" });
    });
    await test("order: in use, with changed files, by the last change, removable last; the limit keeps the total", () => {
      assert.deepEqual(branches("AA"), ["in-use", "made-by", "pushed-from", "changed", "by-alias", "by-name", "merged"]);
      const five = load("AA", 5);
      assert.equal(five.rows.length, 5);
      assert.equal(five.total, 7);
    });
    await test("a row's shape, its task by id and by key, and nothing but the known keys", () => {
      put(SCAN, scan([{ ...FACTS[0], remote: "https://user:pass@host/x.git", log: "secret" }, FACTS[2]]));
      const [first, second] = load("AA").rows;
      assert.deepEqual(Object.keys(first).sort(), ["branch", "changed", "changedAt", "merged", "missing", "path", "removable", "repo", "task", "unpushed", "usedBy"]);
      assert.deepEqual(first.task, { id: "T-0001", key: null, title: "First task", href: "/tasks?task=T-0001" });
      assert.deepEqual(second.task, { id: "T-0002", key: "AA-2", title: "Second task", href: "/tasks?task=T-0002" });
      put(SCAN, scan(FACTS));
    });
    await test("a row with a value of the wrong kind is left out and counted; the others stay", () => {
      const wrong: Record<string, unknown>[] = [
        { repo: 7 }, { repo: "" }, { project: 1 }, { branch: false }, { path: null }, { changed: "2" }, { changed: -1 }, { unpushed: 1.5 },
        { merged: "yes" }, { removable: 0 }, { missing: null }, { task: 1 }, { session: {} }, { changedAt: "yesterday" }, { changedAt: undefined },
      ];
      for (const change of wrong) assert.equal(worktreeFact({ ...FACTS[0], ...change }), null, JSON.stringify(change));
      assert.equal(worktreeFact(null), null);
      put(SCAN, scan([{ ...FACTS[1], changed: "2" }, FACTS[0]]));
      const answer = load("AA");
      assert.deepEqual([answer.rows.map((r) => r.branch), answer.total], [["in-use"], 1]);
      assert.deepEqual(reasons(answer), ["Made-up scan: 1 row does not fit and is left out."]);
      put(SCAN, scan(FACTS));
    });
    await test("no scan yet is waiting; a damaged scan, a folder in its place and a failing provider are named; then fine again", () => {
      fs.rmSync(at(SCAN));
      assert.deepEqual(load("AA"), { state: "waiting", rows: [], total: 0, scannedAt: null, stale: false, more: load("AA").more, unread: [] });
      for (const [damage, reason] of [
        [() => put(SCAN, "{ half"), "Made-up scan: The scan file is damaged."],
        [() => fs.mkdirSync(at(SCAN)), "Made-up scan: The scan file could not be opened."],
        [() => put(SCAN, JSON.stringify({ throws: true })), "Made-up scan: The pack's dashboard provider could not answer."],
        [() => put(SCAN, scan([], { fetchedAt: undefined, worktreeFacts: { unread: [`broke at ${root}`] } })), "Made-up scan: Part of the scan could not be read."],
      ] as const) {
        fs.rmSync(at(SCAN), { recursive: true, force: true });
        damage();
        const answer = load("AA");
        assert.deepEqual([answer.state, answer.rows, reasons(answer)], ["ok", [], [reason]]);
        noPath(answer);
      }
      fs.rmSync(at(SCAN), { recursive: true, force: true });
      put(SCAN, scan(FACTS));
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("a stale scan is said and its rows stay; a pack without the facts is old", () => {
      put(SCAN, scan(FACTS, { stale: true }));
      assert.deepEqual([load("AA").state, load("AA").stale, load("AA").total], ["ok", true, 7]);
      put(SCAN, JSON.stringify({ rows: [{ key: "a", type: "worktree" }], cached: true, fetchedAt: now }));
      assert.deepEqual([load("AA").state, load("AA").rows, load("AA").unread], ["old", [], []]);
      put(SCAN, JSON.stringify({ rows: [], cached: true, error: "No scan yet." }));
      assert.equal(load("AA").state, "old");
      put(SCAN, scan(FACTS));
    });
    await test("tasks, presence, the settings and a project file: missing is empty, damaged is named, then fine again", () => {
      const without = (file: string, run: () => void) => {
        const kept = fs.readFileSync(at(file), "utf8");
        try {
          fs.rmSync(at(file));
          run();
        } finally {
          put(file, kept);
        }
      };
      const damaged = (file: string, content: string, run: () => void) => {
        const kept = fs.readFileSync(at(file), "utf8");
        try {
          put(file, content);
          run();
        } finally {
          put(file, kept);
        }
      };
      without(TASK, () => assert.deepEqual([load("AA").rows[0].task, load("AA").unread], [null, []]));
      damaged(TASK, "---\nid: [\n---\n", () => {
        assert.equal(load("AA").rows[0].task, null);
        assert.deepEqual(reasons(load("AA")), ["tasks: The task T-0001 can't be read."]);
      });
      without(session("session-user"), () => assert.deepEqual([load("AA").rows.find((r) => r.branch === "in-use")!.usedBy, load("AA").unread], [null, []]));
      damaged(session("session-user"), "{ half", () => assert.deepEqual(reasons(load("AA")), ["presence: 1 record of working agents can't be read."]));
      without(SETTINGS, () => assert.deepEqual([branches("BB"), load("BB").unread], [["beta-one"], []]));
      damaged(SETTINGS, "projects: [", () => {
        const answer = load("AA");
        assert.equal(answer.total, 5, "only the rows that name the key itself");
        assert.equal(answer.unread[0].source, "project");
        noPath(answer);
      });
      damaged(MANIFEST, "key: [", () => {
        assert.equal(load("AA").unread[0].source, "project");
        noPath(load("AA"));
      });
      assert.deepEqual([load("AA").total, load("AA").unread, load("AA").rows[0].task?.id], [7, [], "T-0001"]);
    });
    await test("a file in place of a listed folder is damage and named; no folder at all is empty; then fine again", () => {
      for (const [dir, source] of [["content/tasks", "tasks"], ["content/projects", "project"], [".dodd/presence", "presence"]]) {
        fs.renameSync(at(dir), at(`${dir}-kept`));
        try {
          if (dir !== "content/tasks") assert.deepEqual(load("AA").unread, [], `no ${dir}`);
          put(dir, "a file");
          const answer = load("AA");
          assert(answer.unread.some((u) => u.source === source), `${dir}: ${JSON.stringify(answer.unread)}`);
          assert(answer.total >= 5, `${dir}: the other sources stay`);
          noPath(answer);
        } finally {
          fs.rmSync(at(dir), { force: true });
          fs.renameSync(at(`${dir}-kept`), at(dir));
        }
      }
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("not allowed, a file and a folder, for every source: named, the rest stays, then fine again", () => {
      const faults = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../ops/scripts/lib/fault-preload.mjs");
      const log = at("faults.log");
      for (const [op, match, source] of [
        ["readFileSync", "scan.json", "Made-up scan"],
        ["readFileSync", "content/tasks/settings.yaml", "project"],
        ["statSync", "content/tasks/settings.yaml", "project"],
        ["readdirSync", "content/projects", "project"],
        ["readFileSync", "content/projects/beta/project.yaml", "project"],
        ["readdirSync", "content/tasks", "tasks"],
        ["readFileSync", "T-0001-first.md", "tasks"],
        ["readdirSync", ".dodd/presence", "presence"],
        ["readFileSync", ".dodd/presence/session-user.json", "presence"],
      ]) {
        fs.rmSync(log, { force: true });
        const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", pathToFileURL(faults).href, "--import", "tsx", fileURLToPath(import.meta.url)], {
          env: { ...process.env, WORKTREES_TEST_CHILD: root, DODD_FAULT_LOG: log, DODD_FAULTS: JSON.stringify([{ op, match, code: "EACCES", times: 99 }]) },
          encoding: "utf8", windowsHide: true,
        });
        const what = `${op} ${match}`;
        assert.equal(run.status, 0, `${what}: ${run.stderr}`);
        assert(fs.existsSync(log), `${what}: the fault fired`);
        const answer = JSON.parse(run.stdout.trim().split("\n").at(-1)!) as ReturnType<typeof load>;
        assert(answer.unread.some((u) => u.source === source), `${what}: ${JSON.stringify(answer.unread)}`);
        noPath(answer);
        if (source !== "Made-up scan") assert(answer.total >= 5, `${what}: the other sources stay (${answer.total})`);
      }
      assert.deepEqual([load("AA").total, load("AA").unread], [7, []]);
    });
    await test("the route: a read with its limit; 400 for a bad one, 404 for an unknown project", async () => {
      const get = async (key: string, query = "") => {
        const res = await GET(new Request(`http://localhost/api/projects/${key}/worktrees${query}`), { params: Promise.resolve({ key }) });
        return [res.status, await res.json()] as const;
      };
      const [status, body] = await get("AA");
      assert.deepEqual([status, body.rows.length, body.total], [200, 5, 7]);
      assert.equal((await get("AA", "?limit=2"))[1].rows.length, 2);
      for (const query of ["?limit=0", "?limit=101", "?limit=two"]) assert.equal((await get("AA", query))[0], 400, query);
      assert.equal((await get("no key"))[0], 400);
      assert.equal((await get("ZZ"))[0], 404);
    });
    await test("with the pack off the answer is off", () => {
      put(CONFIG, "moduleRoots: []\n");
      recheckContributions();
      assert.deepEqual(load("AA"), { state: "off", rows: [], total: 0, scannedAt: null, stale: false, more: null, unread: [] });
    });
    console.log(`project worktrees: ${passed} checks passed`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
