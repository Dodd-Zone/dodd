// What Edit and Write may change in this computer's registry (guard-files.mjs): the folders of a project pass, everything
// else is one question that tells the whole change, and what isn't certain is refused. The switches of Dodd's hooks stay
// refused. Made-up names only, in a temporary workspace; no call is run.
//
//   node plugins/dodd/hooks/guard-files.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLessons } from "./lessons-hook.mjs";

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-files-")));
const ws = path.join(root, "org", "ws");
if (/[\\/]\./.test(root)) throw new Error(`The temporary folder is below a folder that begins with a dot, where the guard refuses these changes. Set another one (TMP, TMPDIR): ${root}`);
const slash = (p) => p.replace(/\\/g, "/");
const at = (...parts) => slash(path.join(root, ...parts));
const ENV = { ...process.env, DODD_HOME: ws, JARVIS_HOME: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_PROTECTED_PATHS: "", DODD_PROTECTED_BRANCHES: "",
  CLAUDE_CONFIG_DIR: path.join(root, "claude-home"), CODEX_HOME: path.join(root, "codex-home"), AGY_HOME: path.join(root, "agy-home") };
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 500)})` : ""}`);
}
function put(file, text) {
  const p = path.join(root, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
}
/** The made-up folders of the rows as this computer writes a full path. */
const local = (input) => (process.platform === "win32" ? JSON.parse(JSON.stringify(input).replace(/(?<![\w:./-])\/(?=(?:work|clones)\/)/g, "C:/")) : input);
/** The hook's answer to one call: { decision, reason }. */
function answer(tool_name, given, harness = "") {
  const tool_input = local(given);
  const out = runLessons("tool", { session_id: "gf", cwd: ws, tool_name, tool_input }, { env: { ...ENV, DODD_HARNESS: harness }, guardsOnly: true })?.hookSpecificOutput;
  return { decision: out?.permissionDecision ?? "pass", reason: out?.permissionDecisionReason ?? "" };
}

const MACHINE = path.join(ws, ".dodd", "machine.yaml");
const BEFORE = `# folders on this computer
version: 1
projects:
  APP:
    dirs:
      - ${at("work/app")}
    repos:
      main: { base: ${at("clones/app")}, ghUser: sample }
packOverrides:
  demo: { enabled: false }
`;
const edit = (old_string, new_string, more = {}) => ["Edit", { file_path: MACHINE, old_string, new_string, ...more }];
const write = (content, file_path = MACHINE) => ["Write", { file_path, content }];
/** One row: the call, the decision, and words that the answer has to have. */
function row(name, [tool, input], want, ...words) {
  const { decision, reason } = answer(tool, input);
  check(name, decision === want && words.every((w) => reason.includes(w)), `${decision}: ${reason}`);
  return reason;
}

try {
  put("org/ws/dodd.config.yaml", "{}\n");
  put("org/ws/content/projects/app/project.yaml", "version: 1\nkey: APP\nname: App\nrepos:\n  - { id: main, remote: sample/app }\n  - { id: site, remote: sample/site }\n");
  put("org/ws/.dodd/machine.yaml", BEFORE);

  // ---------------------------------------------------------------- the folders of a project
  const NEW = "  SITE:\n    dirs: [/work/site]\n    repos: { site: { base: /clones/site } }\n";
  row("another folder of a project", edit("    repos:\n", `      - ${at("work/more")}\n    repos:\n`), "pass");
  row("a project with its folders", edit("packOverrides:", `${NEW}packOverrides:`), "pass");
  row("the clone of a repository that had none", edit("    repos:\n", "    repos:\n      site: { base: /clones/site }\n"), "pass");
  row("the same with Write", write(BEFORE.replace("packOverrides:", `${NEW}packOverrides:`)), "pass");
  row("a folder that goes", edit(`      - ${at("work/app")}`, "      - /work/other"), "pass");
  row("a comment", edit("# folders on this computer", "# this computer"), "pass");
  row("several edits in one call", ["MultiEdit", { file_path: MACHINE, edits: [{ old_string: "    repos:\n", new_string: "      - /work/more\n    repos:\n" }, { old_string: "packOverrides:", new_string: `${NEW}packOverrides:` }] }], "pass");
  put("org/ws/.dodd/machine.yaml", BEFORE.replace(/\n/g, "\r\n"));
  row("a file with other line ends", edit("    repos:\n      main:", "      - /work/more\n    repos:\n      main:"), "pass");
  put("org/ws/.dodd/machine.yaml", BEFORE);
  fs.rmSync(MACHINE);
  row("a new file with folders only", write(`version: 1\nprojects:\n${NEW}`), "pass");
  row("a new file that turns a pack off", write("version: 1\npackOverrides: { demo: { enabled: false } }\n"), "ask", "turn the pack demo off");
  put("org/ws/.dodd/machine.yaml", BEFORE);

  // ---------------------------------------------------------------- the pack switch
  const asked = row("a pack that is turned on", edit("{ enabled: false }", "{ enabled: true }"), "ask", "Dodd asks the user: turn the pack demo on on this computer?", ".dodd", "machine.yaml", "(code ");
  check("the question names nothing else", !/folder|projects/.test(asked), asked);
  row("another pack that is turned off", edit("  demo:", "  other: { enabled: false }\n  demo:"), "ask", "turn the pack other off on this computer");
  row("the switch of a pack that goes", write(BEFORE.replace(/packOverrides:[^]*/, "")), "ask", "remove packOverrides.demo.enabled, now false");
  row("folders and the pack switch in one Write: the question tells both", write(BEFORE.replace("false", "true").replace("packOverrides:", `${NEW}packOverrides:`)), "ask", "turn the pack demo on", "SITE", "/work/site", "/clones/site");
  row("the pack switch among several edits", ["MultiEdit", { file_path: MACHINE, edits: [{ old_string: "# folders on this computer", new_string: "# x" }, { old_string: "enabled: false", new_string: "enabled: true" }] }], "ask", "turn the pack demo on");
  row("... made of two harmless pieces", ["MultiEdit", { file_path: MACHINE, edits: [{ old_string: "enabled: false", new_string: "enabled: fXe" }, { old_string: "fXe", new_string: "true" }] }], "ask", "turn the pack demo on");
  row("a switch that hides behind a comment sign", edit("  demo: {", "  # demo: {"), "ask", "packOverrides");
  row("a switch without a value", edit("{ enabled: false }", "{}"), "ask", "packOverrides.demo.enabled");
  row("an empty part that wasn't there", write(`${BEFORE}providers: {}\n`), "ask", "add providers");
  row("projects without a value", write("version: 1\nprojects:\n"), "ask", "projects");

  // ---------------------------------------------------------------- what else is no folder
  row("the account of a repository", edit("ghUser: sample", "ghUser: other"), "ask", "change projects.APP.repos.main.ghUser from sample to other");
  row("an address that Dodd calls", edit("packOverrides:", "providers: { http: { feed: { url: 'https://example.test/x' } } }\npackOverrides:"), "ask", "add providers.http.feed.url: https://example.test/x");
  row("a key that nobody knows", edit("packOverrides:", "packoverrides: { demo: { enabled: true } }\npackOverrides:"), "ask", "packoverrides");
  row("a setting of a pack in a project", edit("ghUser: sample }", "ghUser: sample, packs: { worktrees: { landing: ff-main } } }"), "ask", "landing", "take the protection off the folder");

  // ---------------------------------------------------------------- the protection of a checkout
  row("the clone of a repository that gets another folder", edit(at("clones/app"), at("clones/other")), "ask", "take the protection off the folder", at("clones/app").split("/").at(-1), "clones/other");
  row("a project that goes with its clone", write("version: 1\npackOverrides: { demo: { enabled: false } }\n"), "ask", "take the protection off the folder", "ghUser");
  put("org/ws/.dodd/machine.yaml", BEFORE.replace("ghUser: sample }", `packs: { worktrees: { protected: ["${at("live/app")}"], protectedBranches: [main] } } }`));
  row("a protected folder that goes", edit(`["${at("live/app")}"]`, "[]"), "ask", "take the protection off the folder", "live/app");
  row("a protected branch that goes", edit("protectedBranches: [main]", "protectedBranches: []"), "ask", "take the protection off the branch main of sample/app");
  row("a folder beside it stays free", edit("    repos:\n", "      - /work/more\n    repos:\n"), "pass");
  put("org/ws/.dodd/machine.yaml", BEFORE);

  // ---------------------------------------------------------------- what isn't certain
  const no = (name, call) => row(name, call, "deny", "use Edit or Write in Claude Code", "Blocked, and not to be done in another way.");
  const FREE = BEFORE.replace("packOverrides:", `${NEW}packOverrides:`);
  // One of these, and every strict reader of the registry refuses the whole file: its folders, homes and providers.
  no("a folder that is no text", edit("    dirs:\n", "    dirs:\n      - { a: 1 }\n"));
  no("a clone that is no text", edit("    repos:\n", "    repos:\n      site: { base: 12 }\n"));
  for (const [name, dir] of [["a folder without its full path", "work/site"], ["an empty folder", '""'], ["a folder with a name that is too long", `/work/${"x".repeat(1000)}`]]) no(name, write(FREE.replace("/work/site", dir)));
  no("a clone without its full path", write(FREE.replace("/clones/site", "clones/site")));
  no("more folders than the readers take", write(FREE.replace("/work/site", Array.from({ length: 101 }, (_, i) => `/work/${i}`).join(", "))));
  no("a project's key in small letters", write(FREE.replace("  SITE:", "  site:")));
  no("... of a project without folders", write(FREE.replace("packOverrides:", "  other: {}\npackOverrides:")));
  no("a repository with a name that the readers refuse", write(FREE.replace("{ site: {", '{ "a b": {')));
  no("a key that stands twice", write(`${FREE}packOverrides: { demo: { enabled: false } }\n`));
  no("a project that stands twice", write(FREE.replace("  SITE:", "  APP: { dirs: [/x] }\n  SITE:")));
  no("an anchor", write(FREE.replace("dirs: [/work/site]", "dirs: &d [/work/site]")));
  no("an alias", write(FREE.replace("dirs: [/work/site]", "dirs: &d [/work/site]").replace("{ base: /clones/site }", "{ base: *d }")));
  no("a tag", write(FREE.replace("[/work/site]", "[!!str /work/site]")));
  no("a tag that nobody knows", write(FREE.replace("[/work/site]", "[!x /work/site]")));
  no("two documents", write(`${FREE}---\nversion: 1\n`));
  no("a directive", write(`%YAML 1.1\n---\n${FREE}`));
  no("a key that joins another part", write(FREE.replace("    dirs: [/work/site]", "    <<: { dirs: [/work/site] }")));
  no("a key that is no name", write(FREE.replace("  SITE:", "  ? [SITE]\n  :")));
  no("a key that is a number", write(FREE.replace("  SITE:", "  12:")));
  no("a key of the language", write(FREE.replace("  SITE:", "  __proto__:")));
  for (const [name, sign] of [["a lone return", "\r"], ["another line sign", "\u2028"], ["a sign that nobody sees", "\0"], ["a mark in the middle", "\uFEFF"]]) no(name, write(FREE.replace("/work/site", `/work/${sign}site`)));
  no("a broken file", write(`${FREE}  x: [\n`));
  no("no mapping", write("- a\n"));
  no("an empty file", write(""));
  no("no version", write(FREE.replace("version: 1\n", "")));
  no("a file that is too long for its readers", write(`${FREE}# ${"x".repeat(260 * 1024)}\n`));
  no("a list of changes that a question can't show", write(FREE.replace("false", "true").replace("/work/site", Array.from({ length: 90 }, (_, i) => `/work/site-${i}`).join(", "))));
  no("a text that isn't there", edit("not in the file", "x"));
  no("a text that is there twice", edit("s:\n", "s: \n"));
  no("an edit without a text", edit("", "version: 1\n"));
  no("a call with two ways to change the file", ["Write", { file_path: MACHINE, content: FREE, old_string: "a", new_string: "b" }]);
  no("an edit that carries a whole text", ["Edit", { file_path: MACHINE, old_string: "# folders on this computer", new_string: "#", content: FREE }]);
  no("an edit with a list of edits", ["Edit", { file_path: MACHINE, edits: [{ old_string: "# folders on this computer", new_string: "#" }] }]);
  no("a list of edits without a list", ["MultiEdit", { file_path: MACHINE, old_string: "# folders on this computer", new_string: "#" }]);
  no("more edits than anybody reads", ["MultiEdit", { file_path: MACHINE, edits: Array.from({ length: 9 }, (_, i) => ({ old_string: i ? `# ${i - 1}` : "# folders on this computer", new_string: `# ${i}` })) }]);
  no("a text taken out, where a tool may take the end of its line as well", edit(" on this computer", ""));
  no("no text at all", ["Write", { file_path: MACHINE }]);
  no("another tool", ["NotebookEdit", { notebook_path: MACHINE, new_source: "x" }]);
  no("a file below it", write(FREE, `${MACHINE}/x`));
  no("the name with a blank behind it", write(FREE, `${MACHINE} `));
  no("the name with a stream", write(FREE, `${MACHINE}:x`));
  for (const harness of ["codex", "antigravity"]) for (const [name, call] of [["a folder", write(FREE)], ["the pack switch", edit("enabled: false", "enabled: true")]]) {
    const { decision, reason } = answer(...call, harness);
    check(`${harness}: ${name} is refused and names the way`, decision === "deny" && reason.includes("do this step in a Claude thread"), `${decision}: ${reason}`);
  }
  for (const command of ["echo x >> .dodd/machine.yaml", "sed -i s/false/true/ .dodd/machine.yaml", "cp a.yaml .dodd/machine.yaml"]) row(`the shell: ${command}`, ["Bash", { command }], "deny", "use Edit or Write in Claude Code");
  put("org/ws/.dodd/machine.yaml", `${BEFORE}${"#\n".repeat(80_000)}`.replace(/\n/g, "\r\n"));
  no("a file that gets too long with its own line ends", edit("# folders on this computer", `# x${"\n#".repeat(12_000)}`));
  put("org/ws/.dodd/machine.yaml", `${BEFORE}packOverrides: {}\n`);
  no("a file that can't be read as it stands", edit("# folders on this computer", "# x"));
  put("org/ws/.dodd/machine.yaml", Buffer.concat([Buffer.from(BEFORE), Buffer.from([0x23, 0xff, 0x0a])]));
  no("a file in another encoding", edit("# folders on this computer", "# x"));

  // ---------------------------------------------------------------- links
  put("org/ws/.dodd/machine.yaml", BEFORE);
  const linked = (name, make, call) => {
    try {
      make();
    } catch {
      console.log(`skip ${name}: this computer makes no such link`);
      return;
    }
    no(name, call);
  };
  const link = path.join(ws, "content", "link.yaml");
  linked("a link to the registry", () => fs.symlinkSync(MACHINE, link), write(FREE, link));
  fs.rmSync(MACHINE);
  put("org/elsewhere.yaml", BEFORE);
  linked("a registry that is a link", () => fs.symlinkSync(path.join(root, "org", "elsewhere.yaml"), MACHINE), write(FREE));
  fs.rmSync(MACHINE, { force: true });
  put("org/ws/.dodd/machine.yaml", BEFORE);
  fs.symlinkSync(path.join(ws, ".dodd"), path.join(ws, "state"), "junction");
  fs.mkdirSync(path.join(ws, ".claude"), { recursive: true });
  fs.symlinkSync(path.join(ws, ".dodd"), path.join(ws, ".claude", "state"), "junction");
  // Only the file's own full path: there the question surely reaches the user.
  for (const [name, file] of [["a link", path.join(ws, "state", "machine.yaml")], ["a link in a harness's own folder", path.join(ws, ".claude", "state", "machine.yaml")], ["a way round", `${ws}${path.sep}content${path.sep}..${path.sep}.dodd${path.sep}machine.yaml`], ["a relative path", ".dodd/machine.yaml"]])
    for (const [what, content] of [["a folder", FREE], ["the pack switch", BEFORE.replace("false", "true")]]) no(`${what} through ${name}`, write(content, file));
  if (process.platform === "win32") for (const [name, file] of [["slashes", slash(MACHINE)], ["capitals", MACHINE.toUpperCase()]]) row(`the same path with ${name}`, write(BEFORE.replace("false", "true"), file), "ask", "turn the pack demo on");
  if (process.platform === "win32") no("the long form of the path", write(FREE, `\\\\?\\${MACHINE}`));
  {
    // A workspace below a folder that a harness treats in its own way.
    const inner = put("org/.claude/ws/.dodd/machine.yaml", BEFORE), home = path.join(root, "org", ".claude", "ws");
    put("org/.claude/ws/dodd.config.yaml", "{}\n");
    put("org/.claude/ws/content/a.md", "x");
    const out = runLessons("tool", { session_id: "gf", cwd: home, tool_name: "Write", tool_input: local({ file_path: inner, content: FREE }) }, { env: { ...ENV, DODD_HOME: home }, guardsOnly: true })?.hookSpecificOutput;
    check("a workspace in such a folder: refused", out?.permissionDecision === "deny", JSON.stringify(out));
  }

  // ---------------------------------------------------------------- the switches of the hooks stay the user's own
  const SETTINGS = JSON.stringify({ model: "x", enabledPlugins: { "dodd@dodd": true } }, null, 2);
  const settings = put("claude-home/settings.json", SETTINGS);
  for (const file of [settings, put("org/ws/.claude/settings.json", SETTINGS), put("project/.claude/settings.local.json", SETTINGS)]) for (const [name, call] of [
    ["an Edit", ["Edit", { file_path: file, old_string: '"dodd@dodd": true', new_string: '"dodd@dodd": false' }]], ["a Write", ["Write", { file_path: file, content: '{"disableAllHooks":true}' }]],
  ]) row(`${name} of the switches of Dodd's hooks in ${path.relative(root, file)}`, call, "deny", "only the user changes it");
  row("another setting stays free", ["Edit", { file_path: settings, old_string: '"model": "x"', new_string: '"model": "y"' }], "pass");

  // ---------------------------------------------------------------- no secret in a question
  put("org/ws/.dodd/machine.yaml", `${BEFORE}providers: { http: { feed: { token: first-one } } }\n`);
  check("a value whose name says that it is secret isn't shown", !/first-one|second-one/.test(row("a secret that changes", edit("first-one", "second-one"), "ask", "change providers.http.feed.token (its value isn't shown here)")));
  put("org/ws/.dodd/machine.yaml", `${BEFORE}providers: { http: { feed: { headers: [{ token: first-one }] } } }\n`);
  check("nor one inside a list", !/first-one|second-one/.test(row("a secret in a list that changes", edit("first-one", "second-one"), "ask", "change providers.http.feed.headers from")));
  put("org/ws/.dodd/machine.yaml", BEFORE);

  // ---------------------------------------------------------------- one question is one call
  const code = (call) => /\(code ([0-9a-f]{12})\)/.exec(answer(...call).reason)?.[1];
  const calls = [edit("enabled: false", "enabled: true"), edit("{ enabled: false }", "{ enabled: true }"), write(BEFORE.replace("false", "true"))];
  check("the same change in another call has another code", new Set(calls.map(code)).size === 3 && calls.every(code), calls.map(code).join());
  const hidden = answer(...edit("  demo:", '  "de\u202emo": { enabled: false }\n  demo:')).reason;
  check("a sign that turns the text around is written out", hidden.includes("\\u{202e}") && !hidden.includes("\u202e"), hidden);
  check("no file was changed", fs.readFileSync(MACHINE, "utf8") === BEFORE && fs.readFileSync(settings, "utf8") === SETTINGS);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exitCode = 1;
