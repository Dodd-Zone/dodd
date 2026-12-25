// The lessons hook's state guard blocks only calls that reach the live workspace (owner decision Q53), and
// calls that grant or revoke a pack permission there (Q58). Relief is one literal shape: a fixed list of file
// programs whose every path lies in a temp or `.wt` copy. Every council bypass of the earlier shell-parsing
// design (#337, #340) must be blocked: an escaped `.\.` that the shell turns into `..`, a path computed inside an
// interpreter, and a `--yes` built from brace or array expansion. Temp folders only; nothing opens a browser.
//
//   node plugins/dodd/hooks/guard-relief.selftest.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { preToolUse } from "./lessons-hook.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(HERE, "lessons-hook.mjs");
const CORE = path.resolve(HERE, "..", "..", "..").replace(/\\/g, "/");
const WIN = process.platform === "win32";
const BASE_ENV = { ...process.env, DODD_HOME: "", JARVIS_HOME: "", DODD_HARNESS: "", DODD_LESSONS: "", DODD_LESSONS_TOOL: "", DODD_PRESENCE: "0", DODD_NOTICES: "0", DODD_NO_BROWSER: "1" };
// The real (long) path: a short 8.3 temp path would hold a `~`, which never gets relief.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-guard-relief-")));
let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 300)})` : ""}`);
}

function workspace(dir) {
  fs.mkdirSync(path.join(dir, ".dodd", "lessons"), { recursive: true });
  fs.mkdirSync(path.join(dir, ".dodd", "locks"), { recursive: true });
  fs.mkdirSync(path.join(dir, "content"), { recursive: true });
  fs.writeFileSync(path.join(dir, "dodd.config.yaml"), "{}\n");
  return dir;
}
const live = workspace(path.join(root, "live"));
const tmpWs = workspace(path.join(root, "tmpws"));
// Another temp folder stands in for the OS temp folder, so the `.wt` root is tested on its own.
const altTemp = path.join(root, "alt-temp");
fs.mkdirSync(altTemp);
const wtWs = workspace(path.join(root, "x", ".wt", "dodd-core", "slug", "ws"));
const link = path.join(root, "link-to-live");
fs.symlinkSync(live, link, WIN ? "junction" : "dir");

const fwd = (p) => p.replace(/\\/g, "/");
const L = fwd(live);
const T = fwd(tmpWs);
const W = fwd(wtWs);
const J = fwd(link);
const Tb = tmpWs; // native separators, for PowerShell
const Lb = live;

/** The hook is called as a function; a case with its own temp folder needs a process of its own, which also
 *  covers the command line: stdin in, one JSON answer out. */
function decide(tool, input, { cwd = live, env = {}, edit = false } = {}) {
  const call = { session_id: "gr", cwd, tool_name: tool, tool_input: input };
  const full = { ...BASE_ENV, ...env };
  let out = null;
  if (env.TEMP) {
    const r = spawnSync(process.execPath, [HOOK, "tool", ...(edit ? ["--guards-only"] : [])], { input: JSON.stringify(call), encoding: "utf8", env: full, timeout: 15000 });
    out = r.stdout ? JSON.parse(r.stdout) : null;
  } else out = preToolUse(call, { env: full, guardsOnly: edit, gitGuardOn: !edit });
  return out?.hookSpecificOutput?.permissionDecision ?? "none";
}
const fakeTemp = { TEMP: altTemp, TMP: altTemp, TMPDIR: altTemp };
const blocks = (name, tool, input, opts) => {
  const d = decide(tool, input, opts);
  check(`blocks: ${name}`, d === "deny", d);
};
const silent = (name, tool, input, opts) => {
  const d = decide(tool, input, opts);
  check(`silent: ${name}`, d === "none", d);
};
const bash = (command) => ({ command });

try {
  // ---- Council round 3 bypasses (#337, #340) -------------------------------------------------------
  // 1. An escaped `.\.` that the shell turns into `..`.
  blocks("escaped .\\. turned into ..", "Bash", bash(`rm -rf ${T}/.\\./live/.dodd/lessons`));
  blocks("escaped \\.\\. pair", "Bash", bash(`rm -rf ${T}/\\.\\./live/.dodd/lessons`));
  blocks("escaped dot in a cd target", "Bash", bash(`cd ${T}/.\\. && rm -rf live/.dodd/lessons`));
  blocks("escaped dot in a redirect", "Bash", bash(`echo x > ${T}/.\\./live/.dodd/machine.yaml`));
  blocks("PowerShell .. in a backslash path", "PowerShell", bash(`Remove-Item -Recurse ${Tb}\\..\\live\\.dodd\\lessons`));
  blocks("PowerShell backtick escape", "PowerShell", bash(`Remove-Item ${Tb}\\.`+"`"+`.\\live\\.dodd\\lessons`));
  // 2. Paths computed inside interpreters, including ones that name only a temp path.
  blocks("node -e joining .. onto a temp path", "Bash", bash(`node -e "require('fs').rmSync(require('path').join('${T}','..','live/.dodd/lessons'),{recursive:true})"`));
  blocks("node -e on a temp path", "Bash", bash(`node -e "require('fs').rmSync('${T}/.dodd/lessons',{recursive:true})"`));
  blocks("python -c", "Bash", bash(`python -c "import shutil; shutil.rmtree('${T}/../live/.dodd/lessons')"`));
  blocks("bash -c", "Bash", bash(`bash -c 'rm -rf ${T}/.dodd/lessons'`));
  blocks("sh -c without quotes", "Bash", bash(`sh -c rm ${T}/.dodd/lessons`));
  blocks("pwsh -Command", "Bash", bash(`pwsh -Command Remove-Item ${T}/.dodd/lessons`));
  blocks("PowerShell -EncodedCommand next to a state path", "PowerShell", bash(`powershell -EncodedCommand AAAA ${Tb}\\.dodd\\lessons`));
  blocks("a script file run by node", "Bash", bash(`node ${T}/wipe.mjs ${T}/.dodd/lessons`));
  blocks("perl -e", "Bash", bash(`perl -e 'unlink "${T}/.dodd/machine.yaml"'`));
  blocks("find -delete", "Bash", bash(`find ${T}/.dodd/lessons -delete`));
  blocks("sed -i (its script can write any file)", "Bash", bash(`sed -i s/a/b/ ${T}/.dodd/machine.yaml`));
  // 3. A --yes built at run time.
  const G = `dodd --ws ${T} pack-grant tool acme read`;
  blocks("--yes from brace expansion", "Bash", bash(`${G} --{yes,} --confirm abc123`));
  blocks("--yes from an array", "Bash", bash(`a=(--yes); ${G} "\${a[@]}" --confirm abc123`));
  blocks("--yes from an array without quotes", "Bash", bash(`a=(--yes) && ${G} \${a[0]} --confirm abc123`));
  blocks("--yes with an escape", "Bash", bash(`${G} --y\\es --confirm abc123`));
  blocks("--yes from ANSI-C quoting", "Bash", bash(`${G} $'--yes' --confirm abc123`));
  blocks("--yes split by quotes", "Bash", bash(`${G} --ye''s --confirm abc123`));
  blocks("--yes in double quotes", "Bash", bash(`${G} "--yes" --confirm abc123`));
  blocks("--yes from a variable", "Bash", bash(`Y=--yes; ${G} $Y --confirm abc123`));
  blocks("--yes from a substitution", "Bash", bash(`${G} $(echo --yes) --confirm abc123`));
  blocks("--yes from backticks", "Bash", bash(`${G} \`echo --yes\` --confirm abc123`));
  blocks("--yes through xargs", "Bash", bash(`echo --yes --confirm abc123 | xargs ${G}`));
  blocks("words from a file through xargs", "Bash", bash("xargs -a words.txt node ops/scripts/pack-grant.mjs"));
  blocks("words from a file through xargs in PowerShell", "PowerShell", bash("xargs -a words.txt dodd pack-grant"));
  blocks("words from a pipe through xargs", "Bash", bash("cat words.txt | xargs dodd pack-grant"));
  blocks("words through xargs in an MCP shell tool", "mcp__shell__run_command", { command: "cat words.txt | xargs dodd pack-grant" });
  silent("a search for xargs in the grant's script", "Bash", bash("grep -n xargs ops/scripts/pack-grant.mjs"));
  blocks("--yes from a PowerShell array", "PowerShell", bash(`${G} @('--yes') --confirm abc123`));
  blocks("--yes from a PowerShell comma list", "PowerShell", bash(`${G} x,--yes --confirm abc123`));
  blocks("--yes from a PowerShell variable", "PowerShell", bash(`${G} $y --confirm abc123`));

  // ---- Own adversarial variants: state paths that must be blocked ----------------------------------------
  blocks("the live state by absolute path", "Bash", bash(`rm -rf ${L}/.dodd/lessons`));
  blocks("the live state by relative path from the live cwd", "Bash", bash("rm -rf .dodd/lessons"));
  blocks("the whole state after an unchecked cd", "Bash", bash("cd " + T + "; rm -r .dodd"));
  blocks("the state folder after changing to the live root", "Bash", bash("cd " + L + " && rm -rf ./.dodd/"));
  blocks("unchecked change in PowerShell", "PowerShell", bash("Set-Location " + Tb + "; Remove-Item -Recurse .dodd"));
  silent("git index cleanup after cd", "Bash", bash("cd " + T + "; git rm -r --cached .dodd"));
  silent("whole temp state under a checked cd", "Bash", bash("cd " + T + " && rm -r .dodd"));
  silent("read the state directory", "Bash", bash("ls -a .dodd"));
  blocks("a junction in temp pointing at the live workspace", "Bash", bash(`rm -rf ${J}/.dodd/lessons`));
  if (WIN) blocks("an upper-case variant of the live path", "Bash", bash(`rm -rf ${L.toUpperCase()}/.dodd/lessons`));
  if (WIN) blocks("an MSYS /c/ path", "Bash", bash(`rm -rf /c/${L.slice(3)}/.dodd/lessons`));
  if (WIN) blocks("a UNC path", "Bash", bash(`rm -rf //localhost/share/.dodd/lessons`));
  blocks("a trailing-dot name over a junction", "Bash", bash(`rm -rf ${J}./.dodd/lessons`));
  blocks("PowerShell trailing-dot name over a junction", "PowerShell", bash(`Remove-Item -Recurse ${link}.\\.dodd\\lessons`));
  blocks("a dots-only name", "PowerShell", bash(`Remove-Item -Recurse ${Tb}\\...\\.dodd\\lessons`));
  if (!WIN) blocks("a /proc/self/cwd path", "Bash", bash("rm -rf /proc/self/cwd/.dodd/lessons"), { cwd: tmpWs, env: { DODD_HOME: live } });
  blocks("a literal ..", "Bash", bash(`rm -rf ${T}/../live/.dodd/lessons`));
  blocks("a temp path and a live one", "Bash", bash(`rm -rf ${T}/.dodd/lessons ${L}/.dodd/lessons`));
  blocks("a folder above the live workspace", "Bash", bash(`rm -rf ${T}/.dodd/lessons ${fwd(root)}`));
  blocks("cd temp; relative (cd may fail)", "Bash", bash(`cd ${T}; rm -rf .dodd/lessons`));
  blocks("cd temp || relative", "Bash", bash(`cd ${T} || rm -rf .dodd/lessons`));
  blocks("cd into the live workspace", "Bash", bash(`cd ${L} && rm -rf .dodd/lessons`));
  blocks("a relative cd into state (CDPATH)", "Bash", bash("cd .dodd/lessons && rm -rf x"));
  blocks("cd without a target", "Bash", bash("cd && rm -rf .dodd/lessons"));
  blocks("cd - (the previous folder)", "Bash", bash("cd - && rm -rf .dodd/lessons"));
  blocks("mv then a write through the moved folder", "Bash", bash(`mv ${T}/a ${T}/b && rm -rf ${T}/b/j/.dodd/lessons`));
  blocks("a link made in the same command", "Bash", bash(`ln -s ${L} ${T}/j && rm -rf ${T}/j/.dodd/lessons`));
  blocks("a glued option value", "Bash", bash(`cp -t.dodd/lessons ${T}/x`));
  blocks("an --option=value", "Bash", bash(`cp --target-directory=${L}/.dodd/lessons ${T}/x`));
  blocks("a background &", "Bash", bash(`rm ${T}/x & rm .dodd/lessons/x`));
  blocks("a pipe", "Bash", bash(`ls ${T} | rm -rf .dodd/lessons`));
  blocks("a comment", "Bash", bash(`rm -rf ${T}/.dodd/lessons # temp`));
  blocks("a home path", "Bash", bash("rm -rf ~/.dodd/lessons"));
  blocks("a variable path", "Bash", bash("rm -rf $TMP/ws/.dodd/lessons"));
  blocks("a braced variable path", "Bash", bash("rm -rf ${TMPDIR}/ws/.dodd/lessons"));
  blocks("a glob", "Bash", bash(`rm -rf ${T}/.dodd/l*`));
  blocks("an 8.3 short name", "Bash", bash("rm -rf C:/PROGRA~1/ws/.dodd/lessons"));
  blocks("a stray colon (alternate data stream)", "Bash", bash(`echo x > ${T}/a:${L}/.dodd/machine.yaml`));
  blocks("an input redirect", "Bash", bash(`cat < ${T}/x > ${L}/.dodd/machine.yaml`));
  blocks("an assignment before the program", "Bash", bash(`PATH=${T} rm -rf ${T}/.dodd/lessons`));
  blocks("a program given by path", "Bash", bash(`${T}/rm -rf ${T}/.dodd/lessons`));
  blocks("the approval code by name in temp", "Bash", bash(`rm ${T}/activation.mjs ${T}/.dodd/lessons/x`));
  blocks("the apply code by name in temp", "Bash", bash(`touch ${T}/applyUpdate ${T}/.dodd/knowledge-updates/x`));
  blocks("a redirect into the live registry", "Bash", bash(`echo x > ${L}/.dodd/machine.yaml`));
  blocks("a glued redirect into the live registry", "Bash", bash(`echo x >${L}/.dodd/machine.yaml`));
  blocks("a list redirected into live state", "Bash", bash(`ls ${T} > ${L}/.dodd/lessons/log`));
  blocks("copying live state out", "Bash", bash(`cat ${L}/.dodd/lessons/activations.json > ${T}/a`));
  blocks("PowerShell comma array with a live path", "PowerShell", bash(`Remove-Item ${Tb}\\x,${Lb}\\.dodd\\lessons`));
  blocks("PowerShell comma array with a relative path", "PowerShell", bash(`Remove-Item ${Tb}\\x,.dodd\\lessons`));
  blocks("PowerShell $env:TEMP", "PowerShell", bash("Remove-Item $env:TEMP\\ws\\.dodd\\lessons"));
  blocks("PowerShell splatting", "PowerShell", bash(`Remove-Item @p ${Tb}\\.dodd\\lessons`));
  blocks("PowerShell -Path:value", "PowerShell", bash(`Remove-Item -Path:${L}/.dodd/lessons`));
  blocks("PowerShell dot-sourcing", "PowerShell", bash(`. ${Tb}\\x.ps1 ${Tb}\\.dodd\\lessons`));
  blocks("a temp cwd that is itself the live workspace (no DODD_HOME)", "Bash", bash("rm -rf .dodd/lessons"), { cwd: tmpWs });
  blocks("a relative path in Codex (its workdir is unknown)", "Bash", bash("rm -rf .dodd/lessons"), { cwd: tmpWs, env: { DODD_HOME: live, DODD_HARNESS: "codex" } });
  blocks("a relative path in Antigravity", "Bash", bash("rm -rf .dodd/lessons"), { cwd: tmpWs, env: { DODD_HOME: live, DODD_HARNESS: "antigravity" } });
  blocks("a temp path when temp is not a disposable root", "Bash", bash(`rm -rf ${T}/.dodd/lessons`), { env: fakeTemp });

  // ---- Q53: disposable copies get no prompt ------------------------------------------------------
  silent("rm of temp lesson state from the live cwd", "Bash", bash(`rm -rf ${T}/.dodd/lessons`));
  silent("rm -- of temp lesson state", "Bash", bash(`rm -rf -- ${T}/.dodd/lessons`));
  silent("rm of temp knowledge updates", "Bash", bash(`rm -rf ${T}/.dodd/knowledge-updates`));
  silent("mkdir and touch of temp state", "Bash", bash(`mkdir -p ${T}/.dodd/lessons && touch ${T}/.dodd/lessons/activations.json`));
  silent("echo into the temp registry", "Bash", bash(`echo packOverrides >> ${T}/.dodd/machine.yaml`));
  silent("cp into the temp registry", "Bash", bash(`cp ${T}/a.yaml ${T}/.dodd/machine.yaml`));
  silent("mv of temp state", "Bash", bash(`mv ${T}/.dodd/lessons ${T}/old-lessons`));
  silent("cd temp && relative writes", "Bash", bash(`cd ${T} && mkdir -p .dodd/lessons && rm -rf .dodd/lessons`));
  silent("a relative path from a temp cwd with DODD_HOME on the live workspace", "Bash", bash("rm -rf .dodd/lessons"), { cwd: tmpWs, env: { DODD_HOME: live } });
  // Native separators: a backslash is a path separator only in Windows PowerShell.
  silent("PowerShell Remove-Item on temp state", "PowerShell", bash(`Remove-Item -Recurse -Force ${path.join(tmpWs, ".dodd", "lessons")}`));
  silent("a .wt worktree copy", "Bash", bash(`rm -rf ${W}/.dodd/lessons`), { env: fakeTemp });
  silent("Codex: cd temp && relative", "Bash", bash(`cd ${T} && rm -rf .dodd/lessons`), { cwd: live, env: { DODD_HARNESS: "codex" } });
  silent("Codex: an absolute temp path", "Bash", bash(`rm -rf ${T}/.dodd/lessons`), { env: { DODD_HARNESS: "codex" } });
  silent("reading live state", "Bash", bash("cat .dodd/lessons/activations.json"));

  // ---- Q58: the grant store ----------------------------------------------------------------------
  blocks("a write to the live grant store", "Bash", bash("echo {} > .dodd/pack-grants.json"));
  blocks("a literal write to the live grant store", "Bash", bash(`cp ${T}/g.json ${L}/.dodd/pack-grants.json`));
  blocks("removing the live grant lock", "Bash", bash(`rm -rf ${L}/.dodd/locks/pack-grants.lock`));
  blocks("a ? glob on the grant store", "Bash", bash(`rm ${L}/.dodd/pack-grant?.json`));
  blocks("a glob in .dodd", "Bash", bash(`rm ${L}/.dodd/p*`));
  blocks("a glob in the locks folder", "Bash", bash(`rm -rf ${L}/.dodd/locks/*`));
  blocks("the 8.3 name", "PowerShell", bash(`del ${Lb}\\.dodd\\PACK-G~1.JSO`));
  blocks("node -e writing the store", "Bash", bash(`node -e "require('fs').writeFileSync('.dodd/pack-grants.json','{}')"`));
  blocks("a file edit of the live store", "Write", { file_path: path.join(live, ".dodd", "pack-grants.json"), content: "{}" }, { edit: true });
  blocks("a file edit of the live lock", "Write", { file_path: path.join(live, ".dodd", "locks", "pack-grants.lock"), content: "" }, { edit: true });
  blocks("a relative file edit of the store", "Edit", { file_path: ".dodd/pack-grants.json", old_string: "a", new_string: "b" }, { edit: true });
  blocks("an MCP argument through a junction", "mcp__fs__write_file", { path: `${J}/.dodd/pack-grants.json`, content: "{}" });
  silent("removing a temp grant store", "Bash", bash(`rm ${T}/.dodd/pack-grants.json`));
  silent("reading the live grant store", "Bash", bash("cat .dodd/pack-grants.json"));
  silent("a file edit of a temp grant store", "Write", { file_path: path.join(tmpWs, ".dodd", "pack-grants.json"), content: "{}" }, { edit: true });

  // ---- Q58: dodd pack-grant ----------------------------------------------------------------------
  for (const sub of ["task acme --projects A", "tool acme read", "revoke-task acme", "revoke-tool acme read"]) {
    blocks(`pack-grant ${sub.split(" ")[0]} --yes on the inherited workspace`, "Bash", bash(`dodd pack-grant ${sub} --yes --confirm abc123`));
  }
  blocks("--confirm without --yes", "Bash", bash("dodd pack-grant tool acme read --confirm abc123"));
  blocks("--ws on the live workspace", "Bash", bash(`dodd --ws ${L} pack-grant tool acme read --yes --confirm abc123`));
  blocks("--ws through a junction to live", "Bash", bash(`dodd --ws ${J} pack-grant tool acme read --yes --confirm abc123`));
  blocks("a relative --ws", "Bash", bash("dodd --ws . pack-grant tool acme read --yes --confirm abc123"));
  blocks("--ws given twice", "Bash", bash(`dodd --ws ${T} --ws ${L} pack-grant tool acme read --yes --confirm abc123`));
  blocks("--ws=", "Bash", bash(`dodd --ws=${T} pack-grant tool acme read --yes --confirm abc123`));
  blocks("--core next to a temp --ws", "Bash", bash(`dodd --ws ${T} --core ${T} pack-grant tool acme read --yes --confirm abc123`));
  blocks("a DODD_HOME assignment", "Bash", bash(`DODD_HOME=${T} node ${CORE}/ops/scripts/pack-grant.mjs tool acme read --yes --confirm abc123`));
  blocks("pack-grant.mjs directly", "Bash", bash("node ops/scripts/pack-grant.mjs tool acme read --yes --confirm abc123"));
  blocks("pack-grant-cli.ts directly", "Bash", bash("node --import tsx src/pack-grant-cli.ts tool acme read --yes --confirm abc123"));
  blocks("bash -c around it", "Bash", bash(`bash -c 'dodd --ws ${T} pack-grant tool acme read --yes --confirm abc123'`));
  blocks("a second command after a temp one", "Bash", bash(`${G} --yes --confirm abc123; dodd pack-grant tool acme read --yes --confirm abc123`));
  blocks("upper-case --YES", "Bash", bash("dodd pack-grant tool acme read --YES --confirm abc123"));
  blocks("PowerShell with a projects list", "PowerShell", bash(`dodd --ws ${T} pack-grant task acme --projects A,B --yes --confirm abc123`));
  blocks("an MCP shell tool", "mcp__shell__run_command", { command: "dodd pack-grant tool acme read --yes --confirm abc123" });
  blocks("a temp --ws when temp is not a disposable root", "Bash", bash(`${G} --yes --confirm abc123`), { env: fakeTemp });
  silent("a preview", "Bash", bash("dodd pack-grant tool acme read"));
  silent("list", "Bash", bash("dodd pack-grant list --json"));
  silent("an echo of the command", "Bash", bash('echo "dodd pack-grant tool acme read --yes --confirm abc123"'));
  silent("a git log search", "Bash", bash("git log --oneline --grep pack-grant"));
  silent("--yes with a temp --ws", "Bash", bash(`${G} --yes --confirm abc123`));
  silent("dodd.mjs with a temp --ws", "Bash", bash(`node ${CORE}/ops/scripts/dodd.mjs --ws ${T} pack-grant revoke-task acme --yes --confirm abc123`));
  silent("--yes with a .wt --ws", "Bash", bash(`dodd --ws ${W} pack-grant tool acme read --yes --confirm abc123`), { env: fakeTemp });

  // ---- A read that names a browser opener is not one (coordinator item, v0.52) ----------------------
  silent("grep for dodd.mjs open, lessons.mjs approve and open.bat", "Bash", bash(`cd ${W} && grep -n "print\\|openPlan\\|dodd.mjs open\\|function approve" ops/scripts/lessons.mjs | head -20`));
  silent("rg for lessons.mjs approve", "Bash", bash('rg -n "lessons.mjs approve|open.bat" docs plugins'));
  silent("grep -E for open.bat and dodd open", "Bash", bash("grep -rnE 'open\\.bat|dodd open' docs"));
  blocks("a real dodd.mjs open", "Bash", bash("node ops/scripts/dodd.mjs open"));
  blocks("dodd.mjs open after a cd", "Bash", bash(`cd ${W} && node ops/scripts/dodd.mjs open`));
  blocks("dodd.mjs open after a grep", "Bash", bash('grep -n "x" a.md; node ops/scripts/dodd.mjs open'));
  blocks("lessons.mjs approve without --print", "Bash", bash("node ops/scripts/lessons.mjs approve demo"));
  blocks("open.bat", "Bash", bash("cmd /c open.bat"));
  blocks("sed running dodd.mjs open (its e command)", "Bash", bash("sed -n '1e node ops/scripts/dodd.mjs open' a.md"));
  blocks("rg --pre running dodd.mjs open", "Bash", bash("rg --pre 'node ops/scripts/dodd.mjs open' x a.md"));

  // ---- Review round 1 on #356 ----------------------------------------------------------------------
  // 1. A read that runs a command still counts for the browser check.
  blocks("ls $(dodd.mjs open)", "Bash", bash("ls $(node ops/scripts/dodd.mjs open)"));
  blocks('cat "$(dodd open)"', "Bash", bash('cat "$(dodd open)"'));
  blocks("echo with backticks", "Bash", bash("echo `dodd open`"));
  blocks("grep with process substitution", "Bash", bash("grep x <(dodd open)"));
  blocks("PowerShell echo $(dodd open)", "PowerShell", bash("echo $(dodd open)"));
  blocks("PowerShell echo (dodd open)", "PowerShell", bash("echo (dodd open)"));
  blocks("PowerShell echo @(dodd open)", "PowerShell", bash("echo @(dodd open)"));
  blocks("ls $(lessons.mjs approve)", "Bash", bash("ls $(node ops/scripts/lessons.mjs approve abc)"));
  blocks("git grep --open-files-in-pager", "Bash", bash("git grep --open-files-in-pager='dodd open' foo"));
  blocks("git grep -O with its pager", "Bash", bash("git grep -O 'dodd open' foo"));
  blocks("git grep -nO clustered", "Bash", bash("git grep -nO 'dodd open' foo"));
  blocks("a reader in the background with &", "Bash", bash("echo x & dodd open"));
  blocks("GIT_PAGER on a read", "Bash", bash("GIT_PAGER='dodd open' git log"));
  blocks("GIT_EXTERNAL_DIFF on a read", "Bash", bash("GIT_EXTERNAL_DIFF='dodd open' git diff"));
  blocks("sort --compress-program", "Bash", bash("sort --compress-program='dodd open' a.md"));
  // 2. cp and mv glue a value onto -t, -T and -S.
  const lessonsDir = path.join(live, ".dodd", "lessons");
  blocks("cp -tab from inside live state", "Bash", bash(`cp -tab ${T}/.dodd/lessons/f`), { cwd: lessonsDir });
  blocks("mv -Tab", "Bash", bash(`mv -Tab ${T}/.dodd/lessons/f`), { cwd: lessonsDir });
  blocks("cp -rt glued", "Bash", bash(`cp -rtx ${T}/.dodd/lessons/f`), { cwd: lessonsDir });
  blocks("cp -Sx", "Bash", bash(`cp -Sx ${T}/a ${T}/.dodd/machine.yaml`), { cwd: lessonsDir });
  silent("cp -rf between temp paths", "Bash", bash(`cp -rf ${T}/a ${T}/.dodd/lessons`));
  // 3. A path on a drive that does not resolve (a PowerShell-only drive, say).
  if (WIN) {
    const free = "QRSTUVWXYZJKLMNOP".split("").find((d) => !fs.existsSync(`${d}:\\`));
    if (free) {
      blocks("a .wt path on a missing drive", "Bash", bash(`rm -rf ${free}:/.wt/x/.dodd/lessons`));
      blocks("PowerShell .wt path on a missing drive", "PowerShell", bash(`Remove-Item -Recurse ${free}:\\.wt\\x\\.dodd\\lessons`));
    }
  }
  // 4. The grant name with ANSI-C quoting, and --ws after --.
  blocks("pack-gr$'a'nt", "Bash", bash("dodd pack-gr$'a'nt tool acme read --yes --confirm abc123"));
  blocks("--ws after --", "Bash", bash(`dodd pack-grant tool acme read --yes --confirm abc123 -- --ws ${T}`));
  blocks("-- before a temp --ws", "Bash", bash(`dodd pack-grant -- --ws ${T} tool acme read --yes --confirm abc123`));

  // ---- Follow-up: a glob or 8.3 name for the .dodd folder, and a pager glued onto -O -------------------
  blocks("a ? glob on .dodd", "Bash", bash(`rm -rf ${L}/.dod?/lessons`));
  blocks("a * glob on .dodd", "Bash", bash("rm -rf .d*/lessons"));
  blocks("a .* glob", "Bash", bash("rm -rf .*/lessons/activations.json"));
  blocks("a bracket glob on .dodd", "Bash", bash("echo x > .d[o]dd/machine.yaml"));
  blocks("the 8.3 folder name", "Bash", bash(`rm -rf ${L}/DODD~1/lessons`));
  blocks("the 8.3 folder name in PowerShell", "PowerShell", bash(`Remove-Item ${Lb}\\DODD~1\\machine.yaml`));
  blocks("knowledge updates under a glob", "Bash", bash("rm -rf .dod?/knowledge-updates"));
  blocks("the grant lock under a glob", "Bash", bash("rm .dod*/locks/*"));
  blocks("git grep -O glued pager", "Bash", bash("git grep -O'dodd open' foo"));
  blocks("git grep -nO glued pager", "Bash", bash("git grep -nO'node ops/scripts/dodd.mjs open' foo"));
  blocks("git grep -O glued lessons.mjs approve", "Bash", bash("git grep -O'node ops/scripts/lessons.mjs approve x' foo"));
  blocks("git grep -O glued open.bat", "Bash", bash("git grep -Oopen.bat foo"));
  silent("reading state under a glob", "Bash", bash("cat .dod?/lessons/activations.json"));
  silent("deleting a dot-folder that is not .dodd", "Bash", bash("rm -rf node_modules/.cache"));
  silent("a glob in another dot-folder", "Bash", bash("rm -rf .cache/*"));
  silent("a glob on file names", "Bash", bash("rm -f dist/*.map"));
  silent("git grep -O with a plain pager", "Bash", bash("git grep -Oless foo"));

  // ---- Commands that only read files or name something in a text (Q82) ------------------------------
  // Reading the grant's source file; running it is blocked.
  const RUN = "node --import tsx src/pack-grant-cli";
  const HERE = `W=${W}; cd $W;`;
  const diff = `${HERE} git diff HEAD -- src/pack-grant-cli.ts src/pack-grant-cli.selftest.ts | head -20`;
  for (const [name, command] of [
    ["a diff of the grant source", diff],
    ["a search for the grant source", 'grep -rn "pack-grant-cli" --include=*.ts . | grep -v node_modules | head'],
    ["reading pack-grant.mjs from another folder", `G="git -C ${W}"; $G show HEAD:ops/scripts/pack-grant.mjs | cut -c1-80 | head -20`],
    ["lines of the grant source", `${HERE} cat ops/scripts/pack-grant.mjs; sed -n 1,12p src/pack-grant-cli.ts`],
  ]) silent(name, "Bash", bash(command));
  for (const [name, command] of [
    ["running the grant source, even for its help", `${RUN}.ts --help > "$TEMP/help.txt" 2>&1; echo "exit=$?"`],
    ["running the grant source's self-test", `export DODD_NO_BROWSER=1; ${RUN}.selftest.ts 2>&1 | tail -3`],
    ["the grant beside a read of its source", "cat src/pack-grant-cli.ts; dodd pack-grant tool acme read $ARGS"],
    ["the grant source with a variable", `${RUN}.ts tool acme read $ARGS`],
    ["the grant source with a yes", `${RUN}.ts tool acme read --yes 2>&1 | head -3`],
    ["the grant source with a confirm from a variable", `A=--confirm; ${RUN}.ts tool acme read $A abc123`],
    ["the grant code read into a program", "cat ops/scripts/pack-grant.mjs | node -"],
    ["a step beside the read that is no read", `${HERE} hash -r; cat src/pack-grant-cli.ts`],
    ["a read with a variable set before it", `${HERE} LC_ALL=C cat src/pack-grant-cli.ts`],
    ["a filter with one more option", `${HERE} sed -n 1,12p -s src/pack-grant-cli.ts`],
    ["a read with an option that writes", `${HERE} git diff --output=a.txt -- src/pack-grant-cli.ts`],
    ["the same option, shortened", `${HERE} git diff --outp=a.txt -- src/pack-grant-cli.ts`],
    ["the same option in quotes", `${HERE} git diff '--output=a.txt' -- src/pack-grant-cli.ts`],
    ["a read with a variable that has no plain value", `${HERE} cat $X src/pack-grant-cli.ts`],
    ["a reader behind another word", `${HERE} command cat src/pack-grant-cli.ts`],
    ["a reader in quotes", `${HERE} "cat" src/pack-grant-cli.ts`],
    ["a read with words in braces", `${HERE} cat {src/pack-grant-cli.ts,a.txt}`],
    ["another setting beside the read", `${HERE} export PATH=1; cat src/pack-grant-cli.ts`],
    ["a read with such a variable in a string", `${HERE} grep "$X" src/pack-grant-cli.ts`],
    ["a read with a variable that is named again", `X=a; Y=b; ${HERE} grep "$X$Y" -e X -e Y src/pack-grant-cli.ts`],
    ["a search with git grep", `${HERE} git grep -n pack-grant -- src/pack-grant-cli.ts`],
    ["a read over two lines", `${HERE} cat \\\n  src/pack-grant-cli.ts`],
    ["a printf beside the read", `${HERE} printf -v A x; cat src/pack-grant-cli.ts`],
    ["a uniq with two files", `${HERE} uniq a.txt src/pack-grant-cli.ts`],
    ["a sort that writes", `${HERE} cat src/pack-grant-cli.ts | sort --o=a.txt`],
  ]) blocks(name, "Bash", bash(command));
  // A wildcard counts as the .dodd folder only when it can spell it.
  silent("a wildcard in another dot-folder's name", "Bash", bash("rm -rf .cache*/lessons"));
  silent("a list index before a path", "Bash", bash(`python -c "import sys; print(sys.argv[1]+'/*.html')" > a.txt`));
  silent("a selector in a script", "Bash", bash(`node -e "cut('.tab[data-tone]','/* note')"`));
  for (const glob of [".D*", ".[D]ODD", ".?odd", ".do??", ".dodd*", ".[a-z]*", ".d*d", ".do?d/"]) blocks(`the wildcard ${glob}`, "Bash", bash(`rm -rf ${glob}/lessons`));
  // `dodd open` in the text of a here-document.
  const note = `cat > ${T}/note.md <<'EOF'\nStart it with \`dodd start\`, then \`dodd open\`.\nEOF`;
  const script = "node - <<'EOF'\nreplace('README.md', 'dodd open', 'dodd start');\nEOF";
  silent("dodd open in a note", "Bash", bash(`${note}\ngit commit -q -F ${T}/note.md`));
  silent("dodd open in a script that edits text", "Bash", bash(`${script}\ngit diff --stat | grep -vE "^\\s+at "`));
  for (const [name, command] of [
    ["dodd open after the note", `${note}\ndodd open`],
    ["dodd open before the note", `node ops/scripts/dodd.mjs open; ${note}`],
    ["dodd open after the script", `${script}\nnode ops/scripts/dodd.mjs open`],
    ["dodd open in a text for a shell", "bash <<'EOF'\ndodd open\nEOF"],
    ["dodd open in a script that is run", `cat > ${T}/a.sh <<'EOF'\ndodd open\nEOF\nbash ${T}/a.sh`],
    ["dodd open in a text beside a package script", `${note}\nnpm run notes`],
    ["dodd open in a text beside a program given by a variable", `${note}\n$TOOL ${T}/note.md`],
    ["dodd open in a text with an unquoted end word", note.replace("'EOF'", "EOF")],
    ["dodd open after an empty text", `cat > ${T}/note.md <<'EOF'\nEOF\ndodd open\nEOF`],
  ]) blocks(name, "Bash", bash(command));
  for (const harness of ["codex", "antigravity"]) {
    // Their hooks name every shell Bash, PowerShell too: only the wildcard is read there.
    silent(`${harness}: a wildcard in another dot-folder's name`, "Bash", bash("rm -rf .cache*/lessons"), { env: { DODD_HARNESS: harness } });
    blocks(`${harness}: dodd open in a note`, "Bash", bash(note), { env: { DODD_HARNESS: harness } });
    blocks(`${harness}: a read of the grant source`, "Bash", bash(diff), { env: { DODD_HARNESS: harness } });
    blocks(`${harness}: dodd open after the note`, "Bash", bash(`${note}\ndodd open`), { env: { DODD_HARNESS: harness } });
  }
  silent("relief still holds for a literal temp path", "Bash", bash(`rm -rf ${T}/.dodd/lessons`));
  silent("a temp copy of the pack trust record", "Bash", bash(`cp ${T}/a.json ${T}/dodd.packs.trust.json`));
  blocks("the live pack trust record", "Bash", bash(`cp ${T}/a.json ${L}/dodd.packs.trust.json`));
} finally {
  try {
    fs.unlinkSync(link); // remove the link itself, never its target
  } catch {
    try {
      fs.rmdirSync(link);
    } catch {
      /* already gone */
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`${pass}/${total} guard relief checks passed`);
if (pass !== total) process.exitCode = 1;
