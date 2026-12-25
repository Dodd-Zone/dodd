// What Edit and Write may change in this computer's registry and in the switches of Dodd's hooks (guard-files.mjs): the
// folders of a project pass, everything else is one question that tells the whole change, and what isn't certain is
// refused. Made-up names only, in a temporary workspace; no call is run.
//
//   node plugins/dodd/hooks/guard-files.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runLessons } from "./lessons-hook.mjs";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-files-")));
const ws = path.join(root, "org", "ws");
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
/** The hook's answer to one call: { decision, reason }. */
function answer(tool_name, tool_input, harness = "") {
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
  row("a folder that is no text", edit("    dirs:\n", "    dirs:\n      - { a: 1 }\n"), "ask", "dirs");
  row("a clone that is no text", edit("    repos:\n", "    repos:\n      site: { base: 12 }\n"), "ask", "projects.APP.repos.site.base: 12");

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
  row("the folder by another name: the same rules", write(BEFORE.replace("false", "true"), path.join(ws, "state", "machine.yaml")), "ask", "turn the pack demo on");

  // ---------------------------------------------------------------- the switches of the hooks
  const SETTINGS = JSON.stringify({ model: "x", env: { DODD_LESSONS: "1", OTHER_KEY: "made-up-value" }, enabledPlugins: { "dodd@dodd": true, "other@x": true }, hooks: { Stop: [{ hooks: [{ type: "command", command: "node dodd-stop.mjs" }] }] } }, null, 2);
  const settings = put("claude-home/settings.json", SETTINGS);
  const set = (old_string, new_string, file_path = settings) => ["Edit", { file_path, old_string, new_string }];
  const off = row("Dodd's plugin off", set('"dodd@dodd": true', '"dodd@dodd": false'), "ask", "Dodd asks the user: turn the plugin dodd@dodd off?", "settings.json", "(code ");
  check("the question names nothing else that stands in the settings", !/made-up-value|OTHER_KEY|other@x/.test(off), off);
  row("every hook off, beside another setting", set('"model": "x"', '"model": "y",\n  "disableAllHooks": true'), "ask", "switch every hook off");
  row("a variable of Dodd", set('"DODD_LESSONS": "1"', '"DODD_LESSONS": "0"'), "ask", 'change the env entry DODD_LESSONS: 0');
  row("the plugin's line goes", set('    "dodd@dodd": true,\n', ""), "ask", "turn the plugin dodd@dodd off");
  row("a hook of Dodd that runs something else", set("node dodd-stop.mjs", "node dodd-other.mjs"), "ask", "change the hooks entry Stop", "dodd-other.mjs");
  row("a hook of Dodd that goes", write(SETTINGS.replace(/,\s*"hooks"[^]*$/, "\n}"), settings), "ask", "remove the hooks entry Stop");
  row("a new project that switches every hook off", write('{"disableAllHooks":true}', path.join(root, "project", ".claude", "settings.json")), "ask", "switch every hook off");
  row("another setting stays free", set('"model": "x"', '"model": "y"'), "pass");
  // No question shows a secret: a variable is told by its name, and in other places only the secret is left out.
  const SECRET = "ghp_" + "aB3dE5fG7hI9".repeat(3), kept = (name, call, ...words) => check(name, !row(`${name}: asked`, call, "ask", ...words).includes(SECRET));
  kept("a variable that looks like a key", set('"DODD_LESSONS": "1"', `"DODD_LESSONS": "${SECRET}"`), "change the env entry DODD_LESSONS (its value isn't shown here)");
  row("a variable whose name says that it is secret", set('"DODD_LESSONS": "1"', '"DODD_LESSONS": "1", "DODD_API_KEY": "short"'), "ask", "add the env entry DODD_API_KEY (its value isn't shown here)");
  row("a long variable", set('"DODD_LESSONS": "1"', `"DODD_LESSONS": "${"long words ".repeat(12)}"`), "ask", "DODD_LESSONS (its value isn't shown here)");
  kept("a key in the command of a hook", set("node dodd-stop.mjs", `node dodd-stop.mjs --token ${SECRET}`), "change the hooks entry Stop");
  kept("a key in the registry", edit("packOverrides:", `providers: { http: { feed: { key: ${SECRET} } } }\npackOverrides:`), "add providers.http.feed.key: ");
  const never = (name, call) => row(name, call, "deny", "Dodd: this part of the settings switches Dodd's hooks on.");
  never("settings that can't be read afterwards", write("{", settings));
  never("an edit whose text isn't there", set('"dodd@dodd":true', '"dodd@dodd":false'));
  never("a hook too long for a question", set("node dodd-stop.mjs", `node dodd-${"x".repeat(800)}.mjs`));
  for (const harness of ["codex", "antigravity"]) check(`${harness}: the switch is refused and names the way`, /^deny.*do this step in a Claude thread/.test(Object.values(answer(...set('"dodd@dodd": true', '"dodd@dodd": false'), harness)).join(" ")));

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
