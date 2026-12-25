// @selftest react-server
// Self-test: PATCH /api/projects/<KEY>/settings on a made-up workspace. The folder the owner sets on the
// project's Settings tab is what finds the project by a path; the lines of .dodd/machine.yaml that don't change keep
// their bytes; a request that doesn't come from the dashboard's own page writes nothing.
// Run: node --conditions=react-server --import tsx scripts/project-folder.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const temp = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-folder-")));
const workspace = path.join(temp, "ws"), clone = path.join(temp, "clone"), other = path.join(temp, "other");
const inner = path.join(clone, "inner"), second = path.join(temp, "second");
for (const dir of [workspace, clone, other, inner, second]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_WORKSPACE", "DODD_STAGING"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const put = (rel: string, text: string) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};
const MACHINE = ".dodd/machine.yaml";
const machine = () => fs.readFileSync(at(MACHINE), "utf8");
const HOST = "127.0.0.1:38472";
const OWNER = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin" };
/** What an agent's tools can send: no browser headers, an origin it made up, and a page of another site. */
const AGENTS: Record<string, string>[] = [{ host: HOST }, { host: HOST, origin: "http://dodd.example", "sec-fetch-site": "same-origin" }, { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "cross-site" }];

let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`  ok  ${name}`); };

async function main() {
  put("content/projects/atlas/project.yaml", "version: 1\nkey: ATL\nname: Atlas\nrepos:\n  - id: app\n    remote: sample/app\n  - id: web\n    remote: sample/web\n  - id: constructor\n    remote: sample/odd\n");
  put("content/projects/bare/project.yaml", "version: 1\nkey: BARE\nname: Bare\n");
  const { PATCH } = await import("../app/api/projects/[key]/settings/route");
  const { loadProjectSettings } = await import("../lib/data/project-settings-form");
  const { createProjectContextService } = await import("@dodd/project-context");
  const send = async (key: string, body: object, headers: Record<string, string> = OWNER) => {
    const res = await PATCH(new Request(`http://${HOST}/api/projects/${key}/settings`, { method: "PATCH", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ key }) });
    return { status: res.status, body: (await res.json()) as { error?: string; reason?: string; repositories?: { path: string | null }[]; local?: { revision: string | null; dirs: string[] } } };
  };
  const revision = () => loadProjectSettings("ATL")!.local!.revision;
  /** The project that a path belongs to, as project_context answers it. */
  const found = (localPath: string) => {
    const answer = createProjectContextService({ workspaceRoot: workspace }).resolveTarget({ localPath });
    return answer.status === "resolved" ? answer.project.key : "project_unknown";
  };

  await check("before a folder is set, a clone's path finds no project", () => assert.equal(found(clone), "project_unknown"));

  await check("an agent's request is refused and writes nothing", async () => {
    for (const headers of AGENTS) assert.equal((await send("ATL", { revision: null, repo: "app", add: clone, remove: null }, headers)).status, 403, JSON.stringify(headers));
    assert.ok(!fs.existsSync(at(MACHINE)));
  });

  await check("the owner sets a repository's folder, and the path then finds the project", async () => {
    const answer = await send("ATL", { revision: null, repo: "app", add: clone, remove: null });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.repositories![0]!.path, clone);
    assert.equal(found(clone), "ATL");
  });

  await check("a change keeps the other lines of the file byte for byte", async () => {
    fs.writeFileSync(at(MACHINE), `# mine\n${machine()}providers: {a: {b: 1}}  # kept\n`);
    const before = machine();
    assert.equal((await send("BARE", { revision: revision(), repo: null, add: other, remove: null })).status, 200);
    assert.equal(found(other), "BARE");
    for (const line of before.split("\n").filter(Boolean)) assert.ok(machine().split("\n").includes(line), line);
    assert.equal((await send("BARE", { revision: revision(), repo: null, add: null, remove: other })).status, 200);
    assert.equal(machine(), before);
  });

  await check("a stale page, a folder that isn't there, a relative path, a share and an unknown repository write nothing", async () => {
    const before = machine();
    assert.equal((await send("ATL", { revision: null, repo: "app", add: other, remove: null })).body.reason, "changed");
    for (const [body, words] of [
      [{ repo: "app", add: path.join(temp, "gone") }, /no folder there/],
      [{ repo: "app", add: "clone" }, /whole path/],
      [{ repo: "app", add: "\\\\host\\share" }, /network share/],
      [{ repo: "nope", add: other }, /names no repository/],
      [{ repo: "__proto__", add: other }, /names no repository/],
    ] as const) {
      const answer = await send("ATL", { revision: revision(), remove: null, ...body });
      assert.equal(answer.status, 422, JSON.stringify(body));
      assert.match(answer.body.error!, words);
    }
    assert.equal((await send("NOPE", { revision: revision(), repo: null, add: other, remove: null })).status, 404);
    assert.equal(machine(), before);
  });

  await check("taking the folder out again leaves no empty part behind", async () => {
    assert.equal((await send("ATL", { revision: revision(), repo: "app", add: null, remove: clone })).status, 200);
    assert.doesNotMatch(machine(), /ATL|projects/);
    assert.equal(found(clone), "project_unknown");
  });

  /** A change that must be refused with a sentence, the file staying as it is. */
  const refused = async (key: string, repo: string | null, add: string, words: RegExp) => {
    const before = fs.existsSync(at(MACHINE)) ? machine() : null;
    const answer = await send(key, { revision: revision(), repo, add, remove: null });
    assert.equal(answer.status, 422, `${key} ${add}: ${JSON.stringify(answer.body)}`);
    assert.match(answer.body.error!, words);
    assert.equal(fs.existsSync(at(MACHINE)) ? machine() : null, before);
  };
  const saved = async (key: string, repo: string | null, add: string) => {
    const answer = await send(key, { revision: revision(), repo, add, remove: null });
    assert.equal(answer.status, 200, `${key} ${add}: ${JSON.stringify(answer.body)}`);
  };

  await check("the folder of another project is refused, and one inside or around it", async () => {
    await saved("ATL", "app", clone);
    await refused("BARE", null, clone, /is a folder of the project Atlas \(ATL\)/);
    await refused("BARE", null, inner, /lies inside a folder of the project Atlas/);
    await refused("BARE", null, temp, /has inside it a folder of the project/);
    const link = path.join(temp, "link");
    fs.symlinkSync(clone, link, "junction");
    await refused("BARE", null, link, /is a folder of the project Atlas/);
    await saved("BARE", null, other);
    await refused("ATL", "web", other, /is a folder of the project Bare/);
  });

  await check("two repositories of a project can't have one folder, a folder inside another one's stays possible", async () => {
    await refused("ATL", "web", clone, /The repository app has this folder already/);
    await saved("ATL", "web", inner);
    await saved("ATL", "web", second);
  });

  await check("a path with a line break or too long is answered with a sentence about the path", async () => {
    await refused("ATL", "app", `${clone}\nmore`, /line break/);
    await refused("ATL", "app", path.join(temp, "x".repeat(1100)), /longer than 1000 characters/);
  });

  await check("a repository called constructor gets its folder like any other", async () => {
    const odd = path.join(temp, "odd");
    fs.mkdirSync(odd);
    await saved("ATL", "constructor", odd);
    assert.match(machine(), /constructor:/);
    assert.equal(found(odd), "ATL");
  });

  console.log(`project folder: ${passed} checks passed`);
}

main().then(() => { fs.rmSync(temp, { recursive: true, force: true }); process.exit(0); }, (err) => { console.error(err); process.exit(1); });
