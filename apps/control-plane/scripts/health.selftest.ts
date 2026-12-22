// @selftest react-server
// The Markdown link check (ops/scripts/lib/markdown-link-check.mjs): which links are broken, what it
// never touches, long files, the dashboard's form and doctor's number. Temp folders only.
//
//   node --conditions=react-server --import tsx scripts/health.selftest.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

const made: string[] = [];
const temp = () => { const dir = fs.mkdtempSync(path.join(tmpdir(), "dodd-health-")); made.push(dir); return dir; };
const workspace = (files: Record<string, string>) => {
  const ws = temp();
  fs.mkdirSync(path.join(ws, "content"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(ws, rel)), { recursive: true });
    fs.writeFileSync(path.join(ws, rel), text);
  }
  return ws;
};
const home = temp();
let passed = 0;
const check = async (name: string, fn: () => unknown) => { await fn(); passed += 1; console.log(`OK   ${name}`); };
const md = (front: string, body = "") => `---\n${front}\n---\n${body}`;
const lessonFile = (id: string, extra: string) => md(`type: lesson\nid: ${id}\ntitle: Lesson ${id}\ncategory: action\nstatus: active\nseverity: low\ncreated: 2020-01-01\ntriggers:\n  prompt: [made up]\n${extra}`, `# Lesson ${id}\n`);
const today = new Date().toISOString().slice(0, 10);

async function main() {
 try {
  const broken = workspace({
    "CLAUDE.md": "@missing-import.md\n",
    "content/ops-runs/nightly/2020-01/2020-01-05-nightly.md": md("title: Old report\ndate: 2020-01-05", "Body.\n"),
    "content/ops-runs/nightly/2020-01/2020-01-06-nightly.md": md("title: Read report\ndate: 2020-01-06\nreviewed: true", "Body.\n"),
    "content/missions/alpha/README.md": md("title: Alpha", "See [[no-such-page]] and [gone](gone.md).\n"),
    "content/missions/alpha/sessions/2020-01-02-quiet/notes.md": "No summary here.\n",
    "content/vault/lessons/old-one/README.md": lessonFile("old-one", "summary: Never checked again.\nlast_verified: 2020-01-01"),
    "content/vault/lessons/no-summary/README.md": lessonFile("no-summary", `last_verified: ${today}`),
    "content/vault/learnings/sourced/README.md": md("title: Sourced\nsources:\n  - missions/nowhere/README.md", "# Sourced\n"),
    "content/vault/learnings/known-issues/README.md": "| ID | Title | Status | Last seen |\n|---|---|---|---|\n| KI-001 | A made-up issue | open | 2020-01-01 |\n",
    "content/inbox/2020-01-03-idea.md": md("title: An old idea\ncaptured: 2020-01-03T10:00:00Z", "Text.\n"),
    "content/roadmaps/road/README.md": md("title: Road\nstatus: active", "A roadmap.\n"),
    "content/roadmaps/road/streams/1-broken.json": "{ not json",
    "content/projects/atlas/project.yaml": "schema: 1\nkey: ATLAS\nname: Atlas\nunknown_field: {\n",
  });

  await check("links: no file call follows an address that leads out of the workspace", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const away = temp();
    fs.writeFileSync(path.join(away, "private.md"), "# A private title\n");
    const ws = workspace({ "CLAUDE.md": "# Rules\n", "content/a/inside.md": "x\n" });
    const up = path.relative(path.join(ws, "content", "a"), away).replace(/\\/g, "/");
    const bs = String.fromCharCode(92);
    fs.writeFileSync(path.join(ws, "content/top.md"), `[u](${bs}${bs}host${bs}share${bs}n.md) [e](%5C%5Chost%5Cshare%5Cn.md)\n`);
    fs.writeFileSync(path.join(ws, "content/a/page.md"), [
      `[out](${up}/private.md#nope) [gone](${up}/nope.md) [u](../${bs}${bs}host${bs}share${bs}n.md) [e](..%2F%5C%5Chost%5Cshare%5Cn.md)`,
      "[through](door/private.md#nope) [door](door) [rules](../../CLAUDE.md#rules) [bad](../../CLAUDE.md#none)",
    ].join("\n"));
    fs.symlinkSync(away, path.join(ws, "content/a/door"), "junction");
    const allowed = [ws, fs.realpathSync.native(ws)];
    const asked: string[] = [];
    const names = ["statSync", "lstatSync", "readFileSync", "readdirSync", "existsSync", "readlinkSync", "openSync"] as const;
    const real = names.map((n) => fs[n]);
    names.forEach((n, i) => { (fs as any)[n] = (p: unknown, ...rest: unknown[]) => { asked.push(String(p)); return (real[i] as any)(p, ...rest); }; });
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { names.forEach((n, i) => { (fs as any)[n] = real[i]; }); }
    // Where "\" is a letter like any other, such a name is an ordinary missing file of the workspace.
    const targets = got.broken.map((b) => b.target).filter((t) => path.sep === bs || !(t.includes(bs) || t.includes("%5C")));
    assert.deepEqual(targets, ["../../CLAUDE.md#none"]);
    assert.ok(!JSON.stringify(got).includes("A private title"));
    const outside = asked.filter((p) => !allowed.some((root) => !path.relative(root, p).startsWith("..") && !path.isAbsolute(path.relative(root, p))));
    assert.deepEqual(outside, []);
    assert.ok(asked.length > 5);
  });

  await check("links: the workspace may be spelled in other letter case than its folders", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({ "content/a/page.md": "[ok](other.md)\n", "content/a/other.md": "x\n" });
    // Where the file system knows two spellings as one folder, ask by the other one.
    const spelled = fs.existsSync(ws.toUpperCase()) ? ws.toUpperCase() : ws;
    assert.deepEqual(brokenMarkdownLinks(spelled).broken, []);
  });

  await check("links: brackets, spaces, every title form, list-line code, escapes, entities, #top and a BOM", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({
      "content/a/page.md": [
        "[p](paren(1).md) [s](<with space.md> 'a title') [t](amp.md#a--b (title)) [e](a&amp;b.md) [top](amp.md#top) [bom](bom.md#first)",
        "[r]: <with space.md>",
        "- ```js\n  [code](nope-1.md)\n  ```",
        "\\[words](nope-2.md) [words\\](nope-3.md)",
        "[p2](gone(1).md) [s2](<no file.md>)",
        "[r2]: <also gone.md>",
      ].join("\n"),
      "content/a/paren(1).md": "x\n",
      "content/a/with space.md": "x\n",
      "content/a/a&b.md": "x\n",
      "content/a/amp.md": "# A &amp; B\n",
      "content/a/bom.md": "\uFEFF# First\n",
      "content/a/huge.md": "x".repeat(2 * 1024 * 1024 + 1),
      "content/a/going/x.md": "x\n",
    });
    const real = fs.readdirSync;
    (fs as any).readdirSync = (p: string, ...rest: unknown[]) => {
      if (String(p).endsWith("going")) throw Object.assign(new Error("gone"), { code: "ENOENT" });
      return (real as any)(p, ...rest);
    };
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { (fs as any).readdirSync = real; }
    assert.deepEqual(got.broken.map((b) => b.target).sort(), ["also gone.md", "gone(1).md", "no file.md"]);
    assert.deepEqual(got.unread, [{ file: "a/huge.md", why: "too-large" }]);
  });

  await check("links: hostile and long files take neither long nor the square of their length", async () => {
    const { brokenMarkdownLinks, brokenMarkdownLinksAsync } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const open = "](".repeat(50 * 1024);
    const hostile = workspace({ "content/a/heading.md": `# ${open}\n\n${open}\n`, "content/a/spaces.md": `#${" ".repeat(100_000)}\u2028\n` });
    let from = performance.now();
    brokenMarkdownLinks(hostile);
    assert.ok(performance.now() - from < 1500, `${Math.round(performance.now() - from)} ms`);
    const long = workspace({ "content/a/long.md": "## A heading [with](x.md) words\n`code` and [a link](long.md#a-heading-with-words).\n\n".repeat(11_000) });
    let longest = 0, done = false;
    from = performance.now();
    const tick = () => { const now = performance.now(); longest = Math.max(longest, now - from); from = now; if (!done) setImmediate(tick); };
    setImmediate(tick);
    await brokenMarkdownLinksAsync(long);
    done = true;
    console.log(`     longest piece for 1 MB: ${Math.round(longest)} ms`);
    assert.ok(longest < 750, `${Math.round(longest)} ms`);
  });

  await check("links: files, folders, headings, encodings, code, references and letter case", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const page = [
      "[file](other.md) [folder](sub/) [up](../top.md) [space](with%20space.md) ![image](pic.png) [web](https://example.com/x.md)",
      "[heading](other.md#second-part) [again](other.md#second-part-1) [anchor](other.md#named) [own](#here) [line](other.md#L3) [route](/library?item=x)",
      "[ref]: other.md",
      "[^note]: See the log",
      "`[span](nope-1.md)` <!-- [comment](nope-2.md) -->",
      "```\n[fence](nope-3.md)\n```",
      "\n    [indented](nope-4.md)\n",
      "## Here",
      "- item\n\n    [in a list](other.md)",
      "[bad](absent.md) [case](Other.md) [no heading](other.md#third) [own bad](#nowhere)",
      "![lost](lost.png)",
      "[badref]: absent-ref.md",
    ].join("\n");
    const ws = workspace({
      "content/a/page.md": page,
      "content/a/other.md": "# Other\n\n## Second part\n\n## Second part\n\n<a id=\"named\"></a>\n",
      "content/a/sub/x.md": "x\n",
      "content/a/with space.md": "x\n",
      "content/a/pic.png": "x",
      "content/top.md": "x\n",
      "content/a/_template/t.md": "[t](nope-5.md)\n",
      "content/a/tool/node_modules/pkg/README.md": "[t](nope-6.md)\n",
      "content/a/evidence/copy.md": "[t](nope-7.md)\n",
    });
    const got = brokenMarkdownLinks(ws).broken.map((b) => [b.target, b.kind]).sort();
    assert.deepEqual(got, [["#nowhere", "heading"], ["Other.md", "case"], ["absent-ref.md", "missing"], ["absent.md", "missing"], ["lost.png", "missing"], ["other.md#third", "heading"]].sort());
  });

  await check("links: definitions with a long title or their address on the next line, and a folder that can't be read", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const ws = workspace({
      "content/a/page.md": [
        '[a]: gone-1.md "The \\"big\\" plan"', '[b]: gone-2.md "a title', 'that goes on"', "[c]:", "  gone-3.md", "",
        "[^1]: [paper](there.md)", "[S]: [paper title](there.md)", "[TODO]: `a.ts`", "Review", "", "[into](evidence/x.md)",
      ].join("\n"),
      "content/a/there.md": "x\n",
      "content/a/evidence/x.md": "x\n",
    });
    const real = fs.readdirSync;
    (fs as any).readdirSync = (p: string, ...rest: unknown[]) => {
      if (String(p).endsWith("evidence")) throw Object.assign(new Error("closed"), { code: "EACCES" });
      return (real as any)(p, ...rest);
    };
    let got;
    try { got = brokenMarkdownLinks(ws); } finally { (fs as any).readdirSync = real; }
    assert.deepEqual(got.broken.map((b) => b.target).sort(), ["gone-1.md", "gone-2.md", "gone-3.md"]);
    assert.deepEqual(got.unread, [{ file: "a/evidence", why: "unreadable" }]);
  });

  await check("the dashboard's form lets other work through and two calls share one run", async () => {
    const { brokenMarkdownLinks, brokenMarkdownLinksAsync } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    let turns = 0, done = false;
    const tick = () => { turns += 1; if (!done) setImmediate(tick); };
    setImmediate(tick);
    const first = brokenMarkdownLinksAsync(broken, { sliceMs: 0 });
    assert.equal(brokenMarkdownLinksAsync(broken), first, "one run");
    assert.deepEqual(await first, brokenMarkdownLinks(broken));
    done = true;
    assert.ok(turns > 5, `${turns} turns`);
    const again = brokenMarkdownLinksAsync(broken);
    assert.notEqual(again, first, "a later call reads again");
    await again;
  });

  await check("doctor warns with the same number and doesn't fail for it", async () => {
    const { brokenMarkdownLinks } = await import("../../../ops/scripts/lib/markdown-link-check.mjs");
    const script = path.join(path.dirname(SELF), "..", "..", "..", "ops", "scripts", "doctor.mjs");
    const run = spawnSync(process.execPath, [script, "--ws", broken, "--home", home, "--quick", "--json"], { encoding: "utf8" });
    const rows = JSON.parse(run.stdout.slice(run.stdout.search(/[[{]/))) as { rows?: unknown } | unknown[];
    const list = (Array.isArray(rows) ? rows : rows.rows) as { check: string; result: string; detail: string }[];
    const row = list.find((r) => r.check === "links between files")!;
    assert.deepEqual([row.result, /^(\d+) broken/.exec(row.detail)?.[1]], ["warn", String(brokenMarkdownLinks(broken).broken.length)]);
  });

  console.log(`health.selftest: ${passed} checks passed`);
} finally {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
 }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
