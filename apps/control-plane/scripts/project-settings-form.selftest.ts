// @selftest react-server
// Self-test: GET and PUT /api/projects/<KEY>/settings (RD-40) on a made-up workspace, for a project with a
// project.yaml and for one that is only in the task settings: one save is one result (also when the second write
// fails), nothing typed is dropped silently, comments stay, only the dashboard's own page writes.
// Run: node --conditions=react-server --import tsx scripts/project-settings-form.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// As a child process it asks the routes of the parent's workspace, with some file calls failing (see `denied`).
const asked = process.env.RD40_ASK;
const temp = asked ? path.dirname(process.env.RD40_WS!) : fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "dodd-project-settings-")));
const workspace = path.join(temp, "ws");
const clone = path.join(temp, "clone");
fs.mkdirSync(clone, { recursive: true });
Object.assign(process.env, { DODD_HOME: workspace, DODD_SCHEDULER: "0" });
for (const key of ["DODD_TRUSTED_HOSTS", "DODD_ALLOW_REMOTE_WRITES", "DODD_WORKSPACE", "DODD_STAGING"]) delete process.env[key];

const at = (rel: string) => path.join(workspace, rel);
const read = (rel: string) => fs.readFileSync(at(rel), "utf8");
const put = (rel: string, text: string | Uint8Array) => {
  fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
  fs.writeFileSync(at(rel), text);
};

const ATLAS = "content/projects/atlas/project.yaml";
const SETTINGS = "content/tasks/settings.yaml";
const MACHINE = ".dodd/machine.yaml";
const atlas = `# Atlas, by hand
version: 1
key: ATL
name: Atlas  # shown on the page
status: active
purpose: Maps.
branding:
  accent: "#2255aa"
  fonts: {display: serif}  # kept
repos:
  - id: app
    remote: sample/app
  - id: docs
    remote: sample/docs
  - id: tools
    remote: sample/tools
`;
const settings = `# Our projects, by hand
projects:
  # the side one
  - key: SID
    name: Side  # short
    description: A side thing
    dir: /work/side
  - {key: FLO, name: Flow}
  # not to be touched
  - key: LAB
    name: "Lab"
    aliases: [laboratory]
`;
const seed = () => {
  fs.rmSync(workspace, { recursive: true, force: true });
  put(ATLAS, atlas);
  put("content/projects/bare/project.yaml", "version: 1\nkey: BARE\nname: Bare\n");
  put(SETTINGS, settings);
  put(MACHINE, `version: 1\nprojects:\n  ATL:\n    repos:\n      app: {base: ${JSON.stringify(clone)}}\n      docs: {base: ${JSON.stringify(path.join(temp, "gone"))}}\n`);
};

/** Every file and folder of the workspace with its bytes. */
const snapshot = () => Object.fromEntries(fs.readdirSync(workspace, { recursive: true, withFileTypes: true }).map((e) => {
  const file = path.join(e.parentPath, e.name);
  return [path.relative(workspace, file).replaceAll("\\", "/"), e.isFile() ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "folder"];
}).filter(([rel]) => !rel.startsWith(".dodd/locks")));

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("made-up")]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const image = (bytes: Buffer, type = "image/png") => ({ type, data: bytes.toString("base64") });

/** Make the atomic rename onto `target` fail, instead of the write or after it, until the answer is called. */
function breakWrite(target: string, when: "instead" | "after") {
  const rename = fs.renameSync;
  fs.renameSync = ((from: string, to: string) => {
    if (path.resolve(String(to)) !== path.resolve(at(target))) return rename(from, to);
    if (when === "after") rename(from, to);
    else fs.rmSync(from);
    throw Object.assign(new Error("made-up disk failure"), { code: "ENOSPC" });
  }) as typeof fs.renameSync;
  syncBuiltinESMExports();
  return () => { fs.renameSync = rename; syncBuiltinESMExports(); };
}

const HOST = "127.0.0.1:38472";
const BROWSER: Record<string, string> = { host: HOST, origin: `http://${HOST}`, "sec-fetch-site": "same-origin", "content-type": "application/json" };

let passed = 0;
const check = async (name: string, fn: () => unknown) => { seed(); await fn(); passed += 1; console.log(`  ok  ${name}`); };

void (async () => {
  const route = await import("../app/api/projects/[key]/settings/route");
  const { GET: logoRoute } = await import("../app/api/projects/[key]/assets/logo/route");
  const { middleware } = await import("../middleware");
  const { takeLock, releaseLock } = await import("../../../packages/core-lib/src/locks.mjs");
  const context = (key: string) => ({ params: Promise.resolve({ key }) });
  const url = (key: string) => `http://${HOST}/api/projects/${key}/settings`;
  const get = async (key: string) => {
    const res = await route.GET(new Request(url(key), { headers: { host: HOST } }), context(key));
    return { status: res.status, body: await res.json() };
  };
  const { loadTaskSettings, projectResolver, saveTaskProject } = await import("@dodd/tasks");
  const listed = () => loadTaskSettings(at("content")).projects.map((p) => p.key);
  const put_ = async (key: string, body: unknown, headers = BROWSER) => {
    const res = await route.PUT(new Request(url(key), { method: "PUT", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), context(key));
    return { status: res.status, body: await res.json() };
  };
  if (asked) {
    const answers = [];
    for (const [key, rest] of JSON.parse(asked) as [string, object?][]) {
      const form = await get(key);
      answers.push(rest ? await put_(key, { ifRevision: form.body.revision ?? "x", ...rest }) : form);
    }
    console.log(`ASKED ${JSON.stringify(answers)}`);
    return;
  }
  const send = async (key: string, body: unknown, headers = BROWSER) => {
    const before = listed();
    const res = await put_(key, body, headers);
    if (res.status === 200) assert.deepEqual(before.filter((k) => !listed().includes(k)), [], `a project is gone after a save of ${key}`);
    return res;
  };
  const revision = async (key: string) => (await get(key)).body.revision as string;
  const save = async (key: string, rest: object) => send(key, { ifRevision: await revision(key), ...rest });
  const fields = (body: { issues?: { field: string }[] }) => (body.issues ?? []).map((i) => i.field).sort();
  /** A save that must be refused and change nothing. */
  const refused = async (key: string, rest: object, status: number, names?: string[]) => {
    const ifRevision = await revision(key);
    const before = snapshot();
    const res = await send(key, { ifRevision, ...rest });
    assert.equal(res.status, status, JSON.stringify([rest, res.body]).slice(0, 400));
    if (names) assert.deepEqual(fields(res.body), names, JSON.stringify(res.body));
    assert.deepEqual(snapshot(), before, JSON.stringify(rest).slice(0, 200));
    return res.body;
  };

  await check("the same form for both kinds", async () => {
    const file = (await get("ATL")).body;
    assert.deepEqual(file.values, { name: "Atlas", description: "Maps.", status: "active", color: "#2255aa", aliases: [], defaultTab: null });
    assert.deepEqual(file.editable, ["name", "description", "status", "color", "aliases", "defaultTab", "logo"]);
    assert.equal(file.kind, "file");
    assert.equal(file.folder, at("content/projects/atlas"));
    assert.deepEqual([file.logo, file.unread], [null, []]);
    const entry = (await get("SID")).body;
    assert.deepEqual(entry.values, { name: "Side", description: "A side thing", status: null, color: null, aliases: [], defaultTab: null });
    assert.deepEqual(entry.editable, ["name", "description", "color", "aliases"]);
    assert.deepEqual([entry.kind, entry.folder, entry.logo, entry.repositories], ["settings", "/work/side", null, []]);
    for (const key of ["NOPE", "nope", "../x"]) assert.equal((await get(key)).status, 404, key);
    assert.equal((await send("NOPE", { ifRevision: "x" })).status, 404);
  });

  await check("each editable field of a project.yaml is saved and read back; comments stay", async () => {
    const values = { name: "Atlas Maps", description: "Maps, # not a comment:\nand a second line", status: "paused", color: "#000000", aliases: ["AM"], defaultTab: "tasks" };
    const earlier = (await get("ATL")).body;
    await new Promise((later) => setTimeout(later, 5));
    const res = await save("ATL", { patch: values });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.warnings, []);
    const now = (await get("ATL")).body;
    assert.ok(earlier.readAt < res.body.readAt && res.body.readAt <= now.readAt, "the page can tell which form is the later one");
    assert.deepEqual(now.values, { ...values, aliases: ["Atlas", "AM"] });
    assert.equal(now.revision, res.body.revision);
    for (const line of ["# Atlas, by hand\n", "name: Atlas Maps  # shown on the page\n", "  fonts: {display: serif}  # kept\n", "  - id: app\n    remote: sample/app\n"]) assert.ok(read(ATLAS).includes(line), line);
    // Emptied optional fields are removed.
    const cleared = await save("ATL", { patch: { description: "  ", status: null, color: "", defaultTab: null } });
    assert.deepEqual(cleared.body.values, { name: "Atlas Maps", description: null, status: null, color: null, aliases: ["Atlas", "AM"], defaultTab: null });
  });

  await check("each editable field of a settings entry is saved and read back; comments and other entries stay", async () => {
    const res = await save("SID", { patch: { name: "Side Quest", description: "Two\nlines: # here", color: "#abcdef", aliases: ["SQ"] } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // The old name stays, so a task filed under it stays in the project.
    assert.deepEqual((await get("SID")).body.values, { name: "Side Quest", description: "Two\nlines: # here", status: null, color: "#abcdef", aliases: ["SQ", "Side"], defaultTab: null });
    const projectOf = projectResolver(loadTaskSettings(at("content")));
    assert.deepEqual(["Side", "Side Quest", "SQ"].map(projectOf), ["SID", "SID", "SID"]);
    const text = read(SETTINGS);
    for (const part of ["# Our projects, by hand\nprojects:\n  # the side one\n  - key: SID\n    name: Side Quest  # short\n", "    dir: /work/side\n", settings.slice(settings.indexOf("  - {key: FLO"))]) assert.ok(text.includes(part), `${part}\n---\n${text}`);
    const cleared = await save("SID", { patch: { description: null, color: "" } });
    assert.deepEqual([cleared.body.values.description, cleared.body.values.color], [null, null]);
    // A one-line flow entry, and a file with Windows line ends.
    assert.equal((await save("FLO", { patch: { description: "Flowing" } })).status, 200);
    assert.ok(read(SETTINGS).includes("  - {key: FLO, name: Flow, description: Flowing}\n  # not to be touched\n"), read(SETTINGS));
    put(SETTINGS, `\uFEFF${settings.replaceAll("\n", "\r\n")}`);
    assert.equal((await save("SID", { patch: { description: "CRLF", color: "#010203" } })).status, 200);
    assert.ok(read(SETTINGS).startsWith("\uFEFF# Our projects, by hand\r\n"));
    assert.equal(read(SETTINGS).replaceAll("\r\n", "").includes("\n"), false, JSON.stringify(read(SETTINGS)));
    assert.ok(read(SETTINGS).includes("    dir: /work/side\r\n    color: \"#010203\"\r\n"), JSON.stringify(read(SETTINGS)));
  });

  await check("text with YAML's own characters comes back as typed, in both kinds, also saved over itself", async () => {
    const texts = [
      "First\n\n  indented, then a tab\there\n- dash: x\n# no comment\n\"two\" 'one' & * ! | > % @ {a: 1} [b]",
      "  trimmed\nlast line  ",
      "true",
      "null",
      "key: value # tail",
      "---\n...",
      "émoji 🙂 and ${x}",
    ];
    for (const key of ["ATL", "SID"]) {
      for (const text of texts) {
        const res = await save(key, { patch: { description: text } });
        assert.equal(res.status, 200, `${key} ${JSON.stringify(text)} ${JSON.stringify(res.body)}`);
        assert.equal((await get(key)).body.values.description, text.trim(), `${key} ${JSON.stringify(text)}`);
      }
    }
  });

  await check("a stale revision is 409 for both kinds; a change of another project is no conflict", async () => {
    const [file, entry] = [await revision("ATL"), await revision("SID")];
    assert.equal((await save("BARE", { patch: { name: "Barer" } })).status, 200);
    assert.equal((await save("LAB", { patch: { name: "Lab two" } })).status, 200);
    put(SETTINGS, `${read(SETTINGS)}statuses:\n  - {id: todo, label: Next, category: open}\n  - {id: done, label: Done, category: closed}\n`);
    assert.equal((await send("ATL", { ifRevision: file, patch: { color: "#111111" } })).status, 200);
    assert.equal((await send("SID", { ifRevision: entry, patch: { color: "#111111" } })).status, 200);
    for (const [key, stale] of [["ATL", file], ["SID", entry]]) {
      const before = snapshot();
      const res = await send(key, { ifRevision: stale, patch: { name: "Late" } });
      assert.deepEqual([res.status, res.body.reason], [409, "changed"]);
      assert.deepEqual(snapshot(), before);
    }
  });

  await check("a field the kind can't store, a lost alias and a bad value are refused by name, never dropped", async () => {
    await refused("SID", { patch: { status: "paused", defaultTab: "tasks", name: "Kept out" } }, 422, ["defaultTab", "status"]);
    await refused("SID", { patch: {}, logo: image(PNG) }, 422, ["logo"]);
    await refused("ATL", { patch: { kind: "tool", logo: "assets/x.png" } }, 422, ["kind", "logo"]);
    await refused("ATL", { name: "Beside the patch" }, 422, ["name"]);
    await refused("LAB", { patch: { aliases: ["other"] } }, 422, ["aliases"]);
    await refused("ATL", { patch: { aliases: ["ok", " "] } }, 422, ["aliases"]);
    await refused("ATL", { patch: { name: "Side", aliases: ["flo"] } }, 422, ["aliases", "name"]);
    await refused("SID", { patch: { name: "Atlas" } }, 422, ["name"]);
    await refused("ATL", { patch: { name: "", color: "red", status: "gone" } }, 422, ["color", "name", "status"]);
    await refused("ATL", { patch: { description: "see C:\\work\\atlas" } }, 422, ["description"]);
    await refused("SID", { patch: { name: "x".repeat(81), description: 7 } }, 422, ["description", "name"]);
    assert.equal((await send("ATL", "{not json")).status, 400);
    assert.equal((await send("ATL", "x".repeat(600 * 1024))).status, 422);
    const before = snapshot();
    assert.equal((await save("ATL", { patch: { name: "Atlas", status: "active" }, logo: null })).status, 200);
    assert.deepEqual(snapshot(), before, "a save that changes nothing writes nothing");
  });

  await check("name and logo are one save; a new logo never overwrites; null leaves the file", async () => {
    const res = await save("ATL", { patch: { name: "Atlas Maps" }, logo: image(PNG) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { path: first, href } = res.body.logo;
    assert.match(first, /^assets\/logo-[0-9a-f]{16}\.png$/);
    assert.match(href, /^\/api\/projects\/ATL\/assets\/logo\?v=[0-9a-f]{12}$/);
    assert.equal(res.body.values.name, "Atlas Maps");
    assert.deepEqual(fs.readFileSync(at(`content/projects/atlas/${first}`)), PNG);
    const second = (await save("ATL", { logo: image(Buffer.concat([PNG, Buffer.from("2")])) })).body.logo.path;
    assert.notEqual(second, first);
    const removed = await save("ATL", { logo: null });
    assert.equal(removed.body.logo, null);
    assert.doesNotMatch(read(ATLAS), /logo/);
    assert.ok(fs.existsSync(at(`content/projects/atlas/${first}`)) && fs.existsSync(at(`content/projects/atlas/${second}`)));
    // The same image again is the same file; a named logo that is gone is said so and can be sent again.
    assert.equal((await save("ATL", { logo: image(PNG) })).body.logo.path, first);
    fs.rmSync(at(`content/projects/atlas/${first}`));
    assert.deepEqual((await get("ATL")).body.unread.map((u: { source: string }) => u.source), ["logo"]);
    assert.equal((await save("ATL", { logo: image(PNG) })).body.logo.path, first);
  });

  await check("a save whose second write fails leaves no half state", async () => {
    const both = { patch: { name: "Atlas Maps" }, logo: image(PNG) };
    // The lock is held: project.yaml is not written, and the image that was, is taken back.
    const lock = at(".dodd/locks/project-identity.lock");
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    assert.ok(takeLock(lock, { pid: process.pid }, { isStale: () => false }).ok);
    try {
      await refused("ATL", both, 503);
    } finally { releaseLock(lock); }
    // The write of project.yaml itself fails.
    let mend = breakWrite(ATLAS, "instead");
    try {
      await refused("ATL", both, 500);
    } finally { mend(); }
    // It fails after project.yaml is in place: the image it names must stay.
    const ifRevision = await revision("ATL");
    mend = breakWrite(ATLAS, "after");
    try {
      assert.equal((await send("ATL", { ifRevision, ...both })).status, 500);
    } finally { mend(); }
    const form = (await get("ATL")).body;
    assert.deepEqual([form.values.name, form.unread], ["Atlas Maps", []]);
    assert.ok(form.logo, "project.yaml names an image that exists");
    // A settings entry is one file.
    mend = breakWrite(SETTINGS, "instead");
    try {
      await refused("SID", { patch: { name: "Never" } }, 500);
    } finally { mend(); }
  });

  await check("a logo that is too large, not an image, lies, names a path or meets a link is refused", async () => {
    const name = { name: "Not saved either" };
    const bad = [
      image(Buffer.concat([PNG, Buffer.alloc(256 * 1024)])),
      image(Buffer.from("hello")),
      image(PNG, "image/jpeg"),
      image(PNG, "text/html"),
      { type: "image/png", data: "not base64!" },
      { ...image(PNG), name: "../../escape.png" },
      { ...image(PNG), path: "/etc/logo.png" },
      "assets/x.png",
    ];
    for (const logo of bad) await refused("ATL", { patch: name, logo }, 422, ["logo"]);
    const outside = path.join(temp, "outside");
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, at("content/projects/atlas/assets"), "junction");
    await refused("ATL", { patch: name, logo: image(PNG) }, 422, ["logo"]);
    assert.deepEqual(fs.readdirSync(outside), []);
    fs.rmSync(at("content/projects/atlas/assets"), { recursive: true, force: true });
    put("content/projects/atlas/assets", "a file");
    await refused("ATL", { patch: name, logo: image(PNG) }, 422, ["logo"]);
  });

  await check("an SVG with a script is stored and served only under the strict response rules", async () => {
    assert.equal((await save("ATL", { logo: image(SVG, "image/svg+xml") })).status, 200);
    const res = await logoRoute(new Request(`http://${HOST}/api/projects/ATL/assets/logo`), context("ATL"));
    assert.equal(res.headers.get("content-type"), "image/svg+xml");
    assert.equal(res.headers.get("content-security-policy"), "sandbox; default-src 'none'");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  });

  await check("only the dashboard's own page writes, also when remote writes are open", async () => {
    const ifRevision = await revision("ATL");
    const before = snapshot();
    const body = { ifRevision, patch: { name: "Elsewhere" } };
    const { origin: _origin, ...noOrigin } = BROWSER;
    const { "sec-fetch-site": _site, ...noSite } = BROWSER;
    const callers = [
      { host: HOST }, noOrigin, noSite,
      { ...BROWSER, origin: "http://evil.example" },
      { ...BROWSER, "sec-fetch-site": "cross-site" },
      { ...BROWSER, "sec-fetch-site": "same-site" },
      { ...BROWSER, host: "evil.example", origin: "http://evil.example" },
    ];
    for (const headers of callers) assert.equal((await send("ATL", body, headers as Record<string, string>)).status, 403, JSON.stringify(headers));
    process.env.DODD_ALLOW_REMOTE_WRITES = "1";
    try {
      const remote = { ...BROWSER, host: "dash.example:443", origin: "https://dash.example:443" };
      for (const headers of [remote, { host: "dash.example" }]) assert.equal((await send("ATL", body, headers as Record<string, string>)).status, 403, JSON.stringify(headers));
    } finally { delete process.env.DODD_ALLOW_REMOTE_WRITES; }
    const { NextRequest } = await import("next/server");
    assert.equal(middleware(new NextRequest(url("ATL"), { method: "PUT", headers: { ...BROWSER, origin: "http://evil.example" } })).status, 403);
    assert.deepEqual(snapshot(), before);
  });

  await check("repositories: none, one, a missing folder, an unbound one; a remote with a sign-in is never shown", async () => {
    assert.deepEqual((await get("BARE")).body.repositories, []);
    assert.deepEqual((await get("ATL")).body.repositories, [
      { name: "app", path: clone, remote: "sample/app", missing: false },
      { name: "docs", path: path.join(temp, "gone"), remote: "sample/docs", missing: true },
      { name: "tools", path: null, remote: "sample/tools", missing: true },
    ]);
    put(MACHINE, "version: 9\n");
    const unknown = (await get("ATL")).body;
    assert.deepEqual(unknown.unread.map((u: { source: string }) => u.source), [MACHINE]);
    assert.deepEqual(unknown.repositories[0], { name: "app", path: null, remote: "sample/app", missing: false });
    put(ATLAS, atlas.replace("remote: sample/app", "remote: https://someone:s3cret@example.com/sample/app"));
    const signedIn = await get("ATL");
    assert.equal(signedIn.status, 422);
    assert.doesNotMatch(JSON.stringify(signedIn.body), /s3cret|someone/);
  });

  await check("a file that can't be read is named without a path, and is never written around", async () => {
    const named = /content\/projects\/atlas\/project\.yaml/;
    put(ATLAS, "version: 1\nkey: SID\nname: [broken\n");
    // Its entry in the task settings is shown, but nothing of it can be changed in the broken file's place.
    const shown = (await get("SID")).body;
    assert.deepEqual([shown.values.name, shown.editable], ["Side", []]);
    assert.match(shown.unread[0].reason, named);
    assert.ok(!JSON.stringify(shown).includes(path.basename(temp)));
    const no = await refused("SID", { patch: { name: "No" } }, 422);
    assert.match(no.error, named);
    // A key with no entry that the broken file may own is not "unknown".
    assert.equal((await get("GHOST")).status, 422);
    // With a neighbour whose key can be read, another entry is saved, but not renamed: it may use the name.
    put(ATLAS, "version: 1\nkey: ATL\nname: Atlas\nbogus: true\n");
    await refused("SID", { patch: { name: "Perhaps taken" } }, 422, ["name"]);
    assert.equal((await save("SID", { patch: { color: "#123456" } })).status, 200);
    // A broken neighbour doesn't hide a good project, and a save says which file it left alone.
    assert.equal((await save("BARE", { patch: { color: "#123456" } })).body.warnings.length, 1);
    seed();
    put(SETTINGS, "projects: [oops\n");
    assert.equal((await get("SID")).status, 422);
    assert.equal((await get("ATL")).status, 200);
  });

  await check("a project.yaml written between braces is refused, not damaged", async () => {
    const shapes = [
      "{version: 1, key: ATL, name: Atlas}\n",
      '{\n  "version": 1,\n  "key": "ATL",\n  "name": "Atlas"\n}\n',
      // Two fields on one line: replacing the line would leave a valid file without the second.
      "{\n  version: 1,\n  key: ATL,\n  name: Atlas, status: active,\n}\n",
    ];
    for (const shape of shapes) {
      put(ATLAS, shape);
      for (const rest of [{ patch: { color: "#000000" } }, { patch: { defaultTab: "tasks" } }, { patch: { name: "Renamed" } }, { logo: image(PNG) }]) {
        const res = await refused("ATL", rest, 422, ["(project)"]);
        assert.match(res.error, /between braces/);
      }
      assert.equal((await get("ATL")).status, 200);
    }
  });

  await check("a rename that would make another project disappear is refused", async () => {
    // Both are named Atlas: the old name would become an alias of the file, and the file takes the entry over.
    put(SETTINGS, settings.replace("name: Side  # short", "name: Atlas"));
    assert.ok(listed().includes("SID"));
    assert.match((await refused("ATL", { patch: { name: "Atlas Maps" } }, 422, ["name"])).error, /SID would be gone/);
    // Both have the alias lab: a rename to it would hand the entry to the file.
    put(ATLAS, atlas.replace("status: active", "status: active\naliases: [lab]"));
    put(SETTINGS, settings.replace("description: A side thing", "aliases: [lab]"));
    assert.ok(listed().includes("SID"));
    assert.match((await refused("SID", { patch: { name: "lab" } }, 422, ["name"])).error, /SID would be gone/);
  });

  await check("while another file can't be read, no name or alias changes; editable and unread say so", async () => {
    const cases = [
      { broken: SETTINGS, text: "projects: [oops\n", patches: [{ name: "Side" }, { aliases: ["SID"] }] },
      { broken: "content/projects/bare/project.yaml", text: "version: 1\nkey: BARE\nname: Bare\nbogus: true\n", patches: [{ name: "Bare" }, { aliases: ["Bare"] }] },
    ];
    for (const { broken, text, patches } of cases) {
      seed();
      put(broken, text);
      const form = (await get("ATL")).body;
      assert.deepEqual(form.editable, ["description", "status", "color", "defaultTab", "logo"]);
      assert.deepEqual(form.unread.map((u: { source: string }) => u.source), [broken]);
      for (const patch of patches) await refused("ATL", { patch }, 422, Object.keys(patch));
      assert.equal((await save("ATL", { patch: { color: "#000000" } })).status, 200);
    }
    const entry = (await get("SID")).body;
    assert.deepEqual([entry.editable, entry.unread[0].source], [["description", "color"], "content/projects/bare/project.yaml"]);
  });

  await check("a settings file is read only when it is good: every other form is named and no name changes", async () => {
    const latin1 = Buffer.from(settings.replace("name: Side  # short", "name: M\u00fcller"), "latin1");
    const utf16 = Buffer.from(settings, "utf16le");
    const file = (data: string | Uint8Array) => () => put(SETTINGS, data);
    const forms: [string, () => void, string][] = [
      ["Latin-1", file(latin1), "M\u00fcller"],
      ["NUL bytes", file(Buffer.alloc(64)), "SID"],
      ["UTF-16 with a BOM", file(Buffer.concat([Buffer.from([0xff, 0xfe]), utf16])), "SID"],
      ["UTF-16 without one", file(utf16), "SID"],
      ["a bare word", file("oops\n"), "SID"],
      ["a list", file("- key: SID\n  name: Side\n"), "SID"],
      ["null", file("~\n"), "SID"],
      ["zero bytes", file(""), "SID"],
      ["a NUL among comments", file("# a\u0000\n"), "SID"],
      // The loader takes all of it for the first line's comment.
      ["lone CR line ends", file(settings.replaceAll("\n", "\r")), "SID"],
      ["content/tasks is a file", () => { fs.rmSync(at("content/tasks"), { recursive: true }); put("content/tasks", "a file"); }, "SID"],
      ["a folder", () => { fs.rmSync(at(SETTINGS)); fs.mkdirSync(at(SETTINGS)); }, "SID"],
      ["a link to nothing", () => { fs.rmSync(at(SETTINGS)); fs.symlinkSync(path.join(temp, "nowhere"), at(SETTINGS), "junction"); }, "SID"],
    ];
    for (const [form, make, alias] of forms) {
      seed();
      make();
      const own = (await get("ATL")).body;
      assert.deepEqual([own.unread.map((u: { source: string }) => u.source), own.editable.includes("name"), own.editable.includes("aliases")], [[SETTINGS], false, false], form);
      const entry = await get("SID");
      assert.deepEqual([entry.status, fields(entry.body)], [422, [SETTINGS]], form);
      const before = snapshot();
      for (const [key, patch, named] of [["ATL", { aliases: [alias] }, "aliases"], ["ATL", { name: alias }, "name"], ["SID", { aliases: [alias] }, SETTINGS]] as const) {
        const res = await put_(key, { ifRevision: own.revision, patch });
        assert.deepEqual([res.status, fields(res.body)], [422, [named]], `${form}: ${key} ${JSON.stringify(res.body)}`);
      }
      assert.deepEqual(snapshot(), before, form);
    }
    // The write keeps its own guard, for a file that changes after the check.
    seed();
    put(SETTINGS, latin1);
    assert.throws(() => saveTaskProject(at("content"), "SID", { color: "#000000" }, fs.statSync(at(SETTINGS)).mtimeMs), /isn't UTF-8/);
    assert.deepEqual(fs.readFileSync(at(SETTINGS)), latin1);
  });

  await check("a good settings file is read: with a BOM, only comments, or no tasks folder at all", async () => {
    put(SETTINGS, `\uFEFF${settings}`);
    assert.deepEqual([(await get("ATL")).body.unread, (await get("SID")).body.values.name], [[], "Side"]);
    assert.equal((await save("SID", { patch: { description: "Marked" } })).status, 200);
    assert.equal((await save("ATL", { patch: { aliases: ["AM"] } })).status, 200);
    for (const text of ["# nothing yet\n", "# a\r\n\r\n  # b\r\n", "\n"]) {
      seed();
      put(SETTINGS, text);
      assert.deepEqual([(await get("ATL")).body.unread, (await get("SID")).status], [[], 404], JSON.stringify(text));
      assert.equal((await save("ATL", { patch: { aliases: ["SID"] } })).status, 200, JSON.stringify(text));
    }
    seed();
    fs.rmSync(at("content/tasks"), { recursive: true });
    assert.deepEqual((await get("ATL")).body.unread, []);
    assert.equal((await save("ATL", { patch: { aliases: ["SID"] } })).status, 200);
  });

  await check("a value another one refers to is refused with a sentence, not a failure", async () => {
    for (const text of [
      settings.replace("description: A side thing", "description: &d A side thing").replace('name: "Lab"', 'name: "Lab"\n    description: *d'),
      settings.replace("description: A side thing", "description: &d A side thing").replace("{key: FLO, name: Flow}", "{key: FLO, name: Flow, description: *d}"),
    ]) {
      put(SETTINGS, text);
      await refused("SID", { patch: { description: "Changed" } }, 422, ["settings.yaml"]);
    }
  });

  await check("each wrong value is answered at its own field", async () => {
    await refused("ATL", { patch: { color: {} } }, 422, ["color"]);
    await refused("SID", { patch: { color: {}, description: [] } }, 422, ["color", "description"]);
    assert.match((await refused("ATL", { patch: { name: "a: b" } }, 422, ["name"])).error, /one letter and a colon/);
    assert.equal((await save("SID", { patch: { name: "a: b" } })).status, 200);
    const deep = `${'{"a":'.repeat(20000)}1${"}".repeat(20000)}`;
    const ifRevision = await revision("ATL");
    const nested = await send("ATL", `{"ifRevision":"${ifRevision}","patch":{"name":${deep}}}`);
    assert.deepEqual([nested.status, fields(nested.body)], [422, ["name"]]);
    const huge = await send("ATL", { ifRevision, patch: { description: "x".repeat(600 * 1024) } });
    assert.deepEqual([huge.status, fields(huge.body)], [422, ["(body)"]]);
  });

  await check("aliases: the limit is said, and more than the limit by hand stays saveable", async () => {
    const many = Array.from({ length: 50 }, (_, i) => `a${i}`);
    put(ATLAS, atlas.replace("status: active", `status: active\naliases: [${many.join(", ")}]`));
    assert.match((await refused("ATL", { patch: { name: "One more" } }, 422, ["name"])).error, /limit of 50 aliases is reached/);
    assert.match((await refused("ATL", { patch: { aliases: [...many, "a50"] } }, 422, ["aliases"])).error, /up to 50/);
    const sixty = Array.from({ length: 60 }, (_, i) => `b${i}`);
    put(SETTINGS, settings.replace("aliases: [laboratory]", `aliases: [${sixty.join(", ")}]`));
    assert.equal((await save("LAB", { patch: { aliases: [...sixty].reverse(), color: "#000000" } })).status, 200);
    assert.ok(read(SETTINGS).includes(`aliases: [${sixty.join(", ")}]`));
    const before = snapshot();
    assert.equal((await save("LAB", { patch: { aliases: [...sixty].reverse() } })).status, 200);
    assert.deepEqual(snapshot(), before, "the same aliases in another order change nothing");
  });

  /** The same requests while each `[call, part of the path]` answers EACCES; nothing may change. */
  const denied = (faults: [string, string][], requests: [string, object?][]) => {
    const fired = path.join(temp, "faults.log");
    fs.rmSync(fired, { force: true });
    const before = snapshot();
    const preload = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../ops/scripts/lib/fault-preload.mjs")).href;
    const run = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", preload, fileURLToPath(import.meta.url)], {
      encoding: "utf8",
      env: { ...process.env, RD40_WS: workspace, RD40_ASK: JSON.stringify(requests), DODD_FAULT_LOG: fired, DODD_FAULTS: JSON.stringify(faults.map(([op, match]) => ({ op, match, code: "EACCES", times: 999 }))) },
    });
    const line = run.stdout.split("\n").find((l) => l.startsWith("ASKED "));
    assert.ok(run.status === 0 && line, run.stderr || run.stdout);
    assert.ok(fs.existsSync(fired), `no fault fired for ${JSON.stringify(faults)}`);
    assert.deepEqual(snapshot(), before, `something was written while ${JSON.stringify(faults)}`);
    const answers = JSON.parse(line.slice(6)) as { status: number; body: any }[];
    // What is said about a source names no path of this PC (the form's folder and repository paths are values).
    for (const { body } of answers) assert.ok(!JSON.stringify([body.unread, body.issues, body.error]).includes(path.basename(temp)), JSON.stringify(body));
    return answers;
  };
  const sources = (answer: { body: { unread?: { source: string }[]; issues?: { field: string }[] } }) => [...(answer.body.unread ?? []).map((u) => u.source), ...(answer.body.issues ?? []).map((i) => i.field)];
  const name = { patch: { name: "Never" } };

  await check("not allowed: each source is named, the good ones stay, nothing is written", async () => {
    // The file closed, the folder closed, and only its dates closed (the read would work).
    for (const faults of [[["readFileSync", "/content/tasks/settings.yaml"]], [["readFileSync", "/content/tasks/"], ["statSync", "/content/tasks/"]], [["statSync", "/content/tasks/settings.yaml"]], [["lstatSync", "/content/tasks/settings.yaml"]]] as [string, string][][]) {
      const [file, entry, entrySave, rename] = denied(faults, [["ATL"], ["SID"], ["SID", name], ["ATL", name]]);
      assert.deepEqual([file.status, sources(file), file.body.editable.includes("name"), file.body.values.name], [200, [SETTINGS], false, "Atlas"]);
      for (const no of [entry, entrySave]) assert.deepEqual([no.status, sources(no)], [422, [SETTINGS]]);
      assert.deepEqual([rename.status, sources(rename)], [422, ["name"]]);
    }
    for (const op of ["readFileSync", "lstatSync"]) {
      const [own, neighbour, entry, save_] = denied([[op, "/projects/atlas/project.yaml"]], [["ATL"], ["BARE"], ["SID"], ["ATL", name]]);
      for (const no of [own, save_]) assert.deepEqual([no.status, /atlas\/project\.yaml/.test(no.body.error)], [422, true], op);
      assert.deepEqual([neighbour.status, sources(neighbour), neighbour.body.values.name], [200, [ATLAS], "Bare"]);
      assert.deepEqual([entry.status, entry.body.editable, sources(entry)], [200, [], ["project.yaml"]]);
    }
    const [entry, file, entrySave] = denied([["readdirSync", "/content/projects"]], [["SID"], ["ATL"], ["SID", name]]);
    assert.deepEqual([entry.status, entry.body.editable, sources(entry), entry.body.values.name], [200, [], ["content/projects"], "Side"]);
    assert.deepEqual([file.status, entrySave.status], [422, 422]);
    const [bound] = denied([["readFileSync", "/.dodd/machine.yaml"]], [["ATL"]]);
    assert.deepEqual([bound.status, sources(bound), bound.body.repositories[0].missing], [200, [MACHINE], false]);
    const [folder] = denied([["statSync", "/clone"]], [["ATL"]]);
    assert.deepEqual([folder.status, sources(folder), folder.body.repositories[0].missing], [200, ["repository app"], false]);
    assert.equal((await save("ATL", { logo: image(PNG) })).status, 200);
    for (const op of ["readFileSync", "lstatSync"]) {
      const [form, again] = denied([[op, "/projects/atlas/assets/"]], [["ATL"], ["ATL", { logo: image(PNG), patch: { color: "#000000" } }]]);
      assert.deepEqual([form.status, sources(form), form.body.logo.href], [200, ["logo"], null], op);
      assert.deepEqual([again.status, sources(again)], [422, ["logo"]], op);
    }
    const [there] = denied([["lstatSync", "/projects/atlas/assets"]], [["ATL", { logo: image(Buffer.concat([PNG, Buffer.from("2")])) }]]);
    assert.deepEqual([there.status, sources(there)], [422, ["logo"]]);
    // Fine again: the next read shows everything.
    const fine = (await get("ATL")).body;
    assert.deepEqual([fine.unread, fine.repositories[0].missing, Boolean(fine.logo), fine.editable.includes("name")], [[], false, true, true]);
    assert.equal((await get("SID")).body.editable.length, 4);
  });

  await check("damaged is named and missing is empty, and a repair shows at the next read", async () => {
    const form = async (key: string) => (await get(key)).body;
    fs.rmSync(at(SETTINGS));
    assert.deepEqual([(await form("ATL")).unread, (await form("ATL")).editable.length, (await get("SID")).status], [[], 7, 404]);
    fs.mkdirSync(at(SETTINGS));
    assert.deepEqual([sources({ body: await form("ATL") }), (await get("SID")).status], [[SETTINGS], 422]);
    fs.rmdirSync(at(SETTINGS));
    put(SETTINGS, settings);
    assert.deepEqual([(await form("ATL")).unread, (await form("SID")).values.name], [[], "Side"]);
    fs.rmSync(at(MACHINE));
    assert.deepEqual([(await form("ATL")).unread, (await form("ATL")).repositories[0]], [[], { name: "app", path: null, remote: "sample/app", missing: true }]);
    assert.equal((await save("ATL", { logo: image(PNG) })).status, 200);
    const logo = `content/projects/atlas/${(await form("ATL")).logo.path}`;
    put(logo, "not an image");
    assert.deepEqual(sources({ body: await form("ATL") }), ["logo"]);
    put(logo, PNG);
    assert.deepEqual((await form("ATL")).unread, []);
    fs.rmSync(at(ATLAS));
    assert.equal((await get("ATL")).status, 404);
    fs.rmSync(at("content/projects"), { recursive: true });
    assert.deepEqual([(await form("SID")).unread, (await form("SID")).editable.length], [[], 4]);
    put("content/projects", "a file");
    assert.deepEqual([sources({ body: await form("SID") }), (await form("SID")).editable], [["content/projects"], []]);
    fs.rmSync(at("content/projects"));
    assert.equal((await form("SID")).editable.length, 4);
  });

  console.log(`project settings form: ${passed} checks passed`);
  fs.rmSync(temp, { recursive: true, force: true });
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
