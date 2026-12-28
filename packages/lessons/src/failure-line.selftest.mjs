// Selftest for the names of failures: node packages/lessons/src/failure-line.selftest.mjs
// which line names a failure, what only looks like an error, secrets, the workspace's list, and the cost.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scaling } from "../../core-lib/src/scaling-cost.mjs";
import { aggregateFacts, collectFacts, extractFacts, factsDir, listFacts, signature } from "./facts.mjs";
import { isNoFailure, notFailuresProblems, readNotFailures } from "./failure-line.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}
const names = (what, text, want) => check(`name: ${what}`, signature(text) === want, signature(text));
const NPM_404 = ["npm error code E404", "npm error 404 Not Found - GET https://registry.example.org/demo", "npm error 404", "npm error 404 Note that you can also install from a", "npm error 404 tarball, folder, http url, or git folder.", "npm error A complete log of this run can be found in: /demo/1.log"].join("\n");

// --- the line that says why
names("a chain, not its first step", "Exit code 1\nOK: CPU 20%\nOK: disk 40%\nError: cannot reach the build server\n", "Exit code N: Error: cannot reach the build server");
names("the last of two errors", "Exit code 1\nError: one\nretrying\nError: two\ndone", "Exit code N: Error: two");
names("Bash", "Exit code 1\nlisting\r\ncat: notes.txt: No such file or directory\r\n", "Exit code N: cat: notes.txt: No such file or directory");
names("PowerShell 5, not the details below the message", "Exit code 1\nOK: CPU 20%\nGet-Item : Cannot find path 'C:\\demo\\x' because it does not exist.\nAt line:1 char:18\n+ Get-Item C:\\demo\\x\n    + CategoryInfo          : ObjectNotFound: (C:\\demo\\x:String) [Get-Item], ItemNotFoundException\n    + FullyQualifiedErrorId : PathNotFound,GetItemCommand", "Exit code N: Get-Item : Cannot find path '<path>' because it does not exist.");
names("PowerShell 7, without its bar and colours", "Exit code 1\nready\n\x1b[31;1mGet-Item: \x1b[0m\nLine |\n   1 |  Get-Item x\n\x1b[31;1m     | \x1b[31;1mCannot find path '/demo/x' because it does not exist.\x1b[0m", "Exit code N: Cannot find path '<path>' because it does not exist.");
names("cmd", "Exit code 1\r\nOK: CPU 20%\r\nThe system cannot find the file specified.\r\n", "Exit code N: The system cannot find the file specified.");
names("Node, not the source line or the stack", "Exit code 1\nstarting\n/demo/x.js:3\n  throw new Error(\"boom\");\n  ^\n\nError: boom\n    at handleError (/demo/x.js:3:9) {\n  code: 'ERR_DEMO'\n}\n\nNode.js v22.1.0", "Exit code N: Error: boom");
names("Python", "Exit code 1\nloading\nTraceback (most recent call last):\n  File \"/demo/a.py\", line 3, in <module>\n    raise ValueError(\"bad\")\nValueError: bad size 12", "Exit code N: ValueError: bad size N");
names("a test run: the failed test, not the summary", "Exit code 1\n== test session starts ==\nFAILED tests/test_a.py::test_x - assert 1 == 2\n== 1 failed, 3 passed in 0.12s ==", "Exit code N: FAILED tests<path> - assert N == N");
names("a test run with only a summary", "Exit code 1\nrunning\n3 passed, 1 failed", "Exit code N: N passed, N failed");
names("TypeScript", "Exit code 2\n> demo@1.0.0 build\nsrc/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.\nFound 1 error in src/a.ts:3", "Exit code N: src<path> error TSN: Type 'string' is not assignable to type 'number'.");
names("Rust, not its closing lines", "Exit code 101\n   Compiling demo v0.1.0 (/demo)\nerror[E0308]: mismatched types\n --> src/main.rs:2:5\nFor more information about this error, try `rustc --explain E0308`.\nerror: could not compile `demo` (bin \"demo\") due to 1 previous error", "Exit code N: error[EN]: mismatched types");
names("Git: why the push was refused", "Exit code 1\nTo https://git.example.org/demo.git\n ! [rejected]        main -> main (non-fast-forward)\nerror: failed to push some refs to 'https://git.example.org/demo.git'\nhint: Updates were rejected because the tip is behind", "Exit code N: ! [rejected] main -> main (non-fast-forward)");
names("npm: the first reason of its block", `Exit code 1\nchecking\n${NPM_404}`, "Exit code N: npm error N Not Found - GET http<path>");
names("npm: the script's own error before npm's block", "Exit code 1\n> demo@1.0.0 test\nError: boom\nnpm error code ELIFECYCLE\nnpm error errno 1\nnpm error command failed\nnpm error command sh -c node x.js", "Exit code N: Error: boom");

for (const [what, below] of [["npm -w", "npm error Lifecycle script `test` failed with error:\nnpm error code 1\nnpm error path /demo\nnpm error command failed"], ["npm 8", "npm ERR! Test failed.  See above for more details."], ["pnpm -r", "/demo/a:\n ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  a@1.0.0 test: `node x.cjs`\nExit status 1"], ["turbo", " ERROR  a#test: command (/demo/a) pnpm run test exited (1)\n\nFailed:    a#test\n\n ERROR  run failed: command  exited (1)"], ["Maven", "[ERROR] \n[ERROR] Re-run Maven using the -X switch to enable full debug logging.\n[ERROR] [Help 1] http://example.org/x"]])
  names(`the step's own error, not the closing line of ${what}`, `Exit code 1\nstart\nError: no database\n${below}`, "Exit code N: Error: no database");
names("go test: the failed test, not its package", "Exit code 1\n--- FAIL: TestAdd (0.00s)\n    a_test.go:3: got 2 want 3\nFAIL\nFAIL\tdemo\t0.003s\nFAIL", "Exit code N: --- FAIL: TestAdd (N.Ns)");
names("go test: a package that does not build keeps its line", "Exit code 1\n# demo\nFAIL\tdemo [build failed]\nFAIL", "Exit code N: FAIL demo [build failed]");
names("a closing line still names a failure when nothing else does", "Exit code 1\nstart\n ERROR  run failed: command  exited (1)", "Exit code N: ERROR run failed: command exited (N)");

names("a linter's finding, not the count below it", "Exit code 1\nOK: CPU 20%\nF401 [*] `os` imported but unused\n --> r.py:1:8\n  |\n1 | import os\n\nFound 1 error.\n[*] 1 fixable with `--fix`.", "Exit code N: FN [*] `os` imported but unused");
names("a linter's finding in one line", "Exit code 1\nr.py:1:8: F401 `os` imported but unused\nFound 3 errors.", "Exit code N: r.py:N:N: FN `os` imported but unused");
names("the signs of a finding without a count name nothing", "Exit code 1\nstart\nSHA256 digest\na.txt:1:2: text", "Exit code N: start");

// --- as before
names("one line", "Error: boom 12", "Error: boom N");
names("no error line", "Exit code 1\nOK: CPU 20%\nall quiet", "Exit code N: OK: CPU N%");
check("name: no output gives an empty one", ["", "\n  \n", null, undefined].every((t) => signature(t) === ""));
names("a refusal of the editor, not the file's text below it", "<tool_use_error>String to replace not found in file.\nString: x\nError: old text</tool_use_error>", "String to replace not found in file.");
for (const line of ["0 errors, 0 warnings", "no error found", "error.log written", "OK: error: handled", "src/error.ts", "lib/my-error: done", "errors: 0, error: none", "warning: error: is a reserved label", "3 passed, 0 failed", "hint: error: see the log", "\u2714 error: is shown"])
  names(`"${line}" is no error line`, `Exit code 1\nstart\n${line}`, "Exit code N: start");

// --- variable parts and secrets
{
  const a = signature("Exit code 1\nx\nError: job 550e8400-e29b-41d4-a716-446655440000 at 10:11:12 in /demo/a took 12 ms, commit 0a1b2c3d4e");
  const b = signature("Exit code 1\ny\nError: job 6ba7b810-9dad-11d1-80b4-00c04fd430c8 at 23:01:02 in /other/b/c took 7 ms, commit ffee00112233");
  check("name: numbers, times, paths and ids fold together", a === b && a === "Exit code N: Error: job <id> at N:N:N in <path> took N ms, commit <id>", [a, b]);
  const token = `ghp_${"A".repeat(36)}`;
  names("a token in the error line is masked", `Exit code 1\nstart\nError: login failed with ${token}`, "Exit code N: Error: login failed with [redacted:token-github]");
  names("a value behind its name is masked", "Exit code 1\nstart\nError: refused, password=hunter22opensesame", "Exit code N: Error: refused, password=[redacted]");
  names("a token beside the error line is absent", `Exit code 1\nuse ${token}\nError: login failed\nused ${token}`, "Exit code N: Error: login failed");
  const below = signature("Exit code 1\nstart\npassword:\nq9xQ2kd8Zz1 FATAL stop");
  check("name: a value whose name stands on the line above is absent", below === "Exit code N: start", below);
  for (const ask of ["password:", "api_key=", "Enter the passphrase for the key:", "\x1b[1mtoken:\x1b[0m", "password:\n", "\"secret\": \""])
    for (const value of ["Error: q9xQ2kd8Zz1", "fatal: q9xQ2kd8Zz1 end", "q9xQ2kd8Zz1: command not found"])
      names(`"${value}" below ${JSON.stringify(ask)}`, `Exit code 1\r\nstart\r\n${ask}\r\n${value}\r\n`, "Exit code N: start");
  const word = "hunterZebraLake";
  for (const ask of ["Password", "Password?", "Enter password >", "**Password:**", "access key:", "signing_key=", "pass:", "OTP:", "passwd:", "pwd:", "passcode:", "PIN:", "private key:", "Authorization:", "cookie:", "credentials:", "password: >- # old", "password: [", "pass\u200bword:", "password\uff1a"])
    for (const value of [`Error: ${word}`, `${word}: command not found`]) {
      const sig = signature(`Exit code 1\nstart\n${ask}\n${value}`);
      check(`name: "${value}" below ${JSON.stringify(ask)} is absent`, sig === "Exit code N: start", sig);
    }
  for (const title of [" FAIL  src/a.test.ts > login > refuses an expired token", "  \u25cf login \u203a refuses a wrong password\n", "all 12 checks pass", " 3 pass"])
    names(`an error below ${JSON.stringify(title)}`, `Exit code 1\nstart\n${title}\nTypeError: x is null`, "Exit code N: TypeError: x is null");
  for (const ask of ["\u25cf Password", "FAIL > password", " FAIL  a.test.ts > password:", "pass", "db pass", "vault2 pass", "db 2 pass", "login for the test pass", "\u25cf login \u203a Password", "\u25cf login \u203a Enter your password", "\u25cf login \u203a New password", " FAIL  vault.example.org > the login > a password", " FAIL  src/a.test.ts > password"])
    names(`a value below ${JSON.stringify(ask)} is absent`, `Exit code 1\nstart\n${ask}\nError: ${word}`, "Exit code N: start");
  names("an error below a line that only speaks of a token", "Exit code 1\nstart\nchecking the token of demo\nError: boom", "Exit code N: Error: boom");
  names("a value in JSON whose name stands on the line above its own", `Exit code 1\nstart\n{"name": "DB_PASSWORD",\n "value": "Error: ${word}"}`, 'Exit code N: "value": "[redacted]"}');
  for (const [what, tail] of [["a key in base64", `whsec_aB3d+${word}/${"Qz4".repeat(7)}= end`], ["a value between tags", `<password>${word}+${"z".repeat(60)}</password> end`], ["a value with a blank between tags", `<password>${word} ${"z".repeat(60)}</password> end`]]) {
    const sigs = Array.from({ length: 80 }, (_, i) => signature(`Error: /${"x".repeat(3900 + i)} ${tail} ${"y ".repeat(200)}`));
    check(`name: no half of ${what} is left where a long line is cut`, sigs.every((s) => !s.includes(word)), sigs.find((s) => s.includes(word)));
  }
  for (const tag of ['<password type="x">', "<password a='1' b='2'>", "<ns:password>", '<ns:Password Type="http://x.example.org/a#Text">', '<token id="a">', '<password type="x"><![CDATA['])
    for (const line of [`${tag}${word} two</x>`, `Error: bad ${tag}${word}</x>`, `Error: bad ${tag}${word}`, `Exit code 1\nstart\nError: bad ${tag}${word} two</x>`]) check(`name: the value in ${JSON.stringify(line)} is masked`, !signature(line).includes(word) && /redacted/.test(signature(line)), signature(line));
  names("a word in the place of a value is no tag", "Exit code 1\nstart\nError: missing argument <token> for login", "Exit code N: Error: missing argument <token> for login");
  const words = "word ".repeat(1000);
  check("name: a long line behind another tag keeps its text", signature(`<p>Error: no route ${words}`).startsWith("<p>Error: no route word") && signature(`Error: Map<string> is wrong ${words}`).startsWith("Error: Map<string> is wrong word"), signature(`<p>Error: no route ${words}`));
  for (const tag of ["<password>", "<password><![CDATA[", '<password type="x">']) {
    const sigs = Array.from({ length: 200 }, (_, i) => signature(`Error: /${"x".repeat(3850 + i)} ${tag}${word} ${"z".repeat(60)}</password> end ${"y ".repeat(200)}`));
    check(`name: no half of a value behind ${tag} is left at the cut`, sigs.every((s) => !s.includes(word)), sigs.find((s) => s.includes(word)));
  }
  for (const between of ["(typed)", "\n(typed)\n", "--------", "********", "\x1b[2m(typed)\x1b[0m", "{"])
    names(`a value below "password:" and ${JSON.stringify(between)}`, `Exit code 1\nstart\npassword:\n${between}\nError: ${word}`, "Exit code N: start");
  for (const between of ["Sorry, try again.", "}", "-----\nlogin refused"]) names(`an error below "password:" and ${JSON.stringify(between)}`, `Exit code 1\nstart\npassword:\n${between}\nError: boom`, "Exit code N: Error: boom");
  names("an error below another heading", "Exit code 1\nstart\nresult:\nError: boom", "Exit code N: Error: boom");
  const cut = Array.from({ length: 45 }, (_, i) => signature(`Error: /${"x".repeat(3950 + i)} ${token} end ${"y ".repeat(500)}`));
  check("name: no half of a token is left where a long line is cut", cut.every((s) => !/ghp_/.test(s)), cut.find((s) => /ghp_/.test(s)));
}

// --- the workspace's list
const ws = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "dodd-failure-line-"));
try {
  const config = (text) => fs.writeFileSync(path.join(ws, "dodd.config.yaml"), text);
  const answer = (id, text) => [
    { message: { content: [{ type: "tool_use", id, name: "Bash", input: { command: id } }] } },
    { message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: text }] } },
  ].map((x) => JSON.stringify(x)).join("\n");
  const transcript = [answer("a", "Exit code 1\nchecked 3\nHOLD: not before Monday"), answer("b", "Exit code 1\nHOLDING on"), answer("c", "Exit code 1\nHOLD\nError: no network")].join("\n");
  const sigs = (list) => extractFacts(transcript, { notFailures: list }).errors.map((x) => x.sig);
  const all = ["Exit code N: checked N", "Exit code N: HOLDING on", "Exit code N: Error: no network"];
  check("list: without it every failure counts", JSON.stringify(sigs(undefined)) === JSON.stringify(all) && JSON.stringify(sigs([])) === JSON.stringify(all), sigs());
  check("list: an answer in it is no failure; a longer word and a real error beside it still are", JSON.stringify(sigs(["HOLD"])) === JSON.stringify(all.slice(1)), sigs(["HOLD"]));
  check("list: an entry can be the error line itself", JSON.stringify(sigs(["Error: no network"])) === JSON.stringify(all.slice(0, 2)), sigs(["Error: no network"]));
  check("list: a broken entry is skipped, the others work", JSON.stringify(sigs([42, "", null, { a: 1 }, "HOLD"])) === JSON.stringify(all.slice(1)), sigs([42, "", null, { a: 1 }, "HOLD"]));
  check("list: an entry with the signs of a pattern is plain text", sigs(["(HOLD", ".*", "H+"]).length === 3 && isNoFailure("a\n  (HOLD x", null, ["(HOLD"]));
  for (const below of [" ELIFECYCLE  Command failed with exit code 1.", "make: *** [Makefile:2: gate] Error 1", "npm error Lifecycle script `gate` failed with error:\nnpm error code 1", "error Command failed with exit code 1."]) {
    const errors = (text) => extractFacts(answer("w", `Exit code 1\n${text}\n${below}`), { notFailures: ["HOLD"] }).errors.length;
    check(`list: an answer above ${JSON.stringify(below.slice(0, 30))} is no failure, a real error is`, errors("HOLD: not yet") === 0 && errors("HOLD\nError: no network") === 1 && errors("HOLD\n1 failed, 3 passed") === 1 && errors("odd") === 1, [errors("HOLD: not yet"), errors("HOLD\nError: no network"), errors("HOLD\n1 failed, 3 passed"), errors("odd")]);
  }
  check("list: an entry is not the start of a longer word in any script", !isNoFailure("\u0416\u0414\u0418\u0422\u0415", null, ["\u0416\u0414\u0418"]) && isNoFailure("\u0416\u0414\u0418: x", null, ["\u0416\u0414\u0418"]) && !isNoFailure("OK\u00c9AN", null, ["OK"]));
  const long = "word word\n".repeat(100_000);
  check("list: found at the start and at the end of a megabyte, not inside a line", isNoFailure(`HOLD\n${long}`, null, ["HOLD"]) && isNoFailure(`${long}HOLD: x`, null, ["HOLD"]) && !isNoFailure(`${long}x HOLD`, null, ["HOLD"]) && !isNoFailure(`${"x".repeat(1 << 20)}HOLD`, null, ["HOLD"]));
  check("list: a denied call stays a denied call", extractFacts(answer("d", "Permission for this action was denied\nHOLD"), { notFailures: ["HOLD", "Permission"] }).denied.length === 1);
  check("list: a name for each broken entry", notFailuresProblems(["HOLD", 42, " "]).length === 2 && /entry 2 .*not a text/.test(notFailuresProblems(["HOLD", 42])[0]) && /not a list/.test(notFailuresProblems("HOLD")[0]) && !notFailuresProblems(undefined).length && !notFailuresProblems(["HOLD"]).length);

  const spellings = ["lessons:\n  notFailures:\n    - HOLD\n    - 'WAIT: x'\n", "lessons:\n  notFailures: [HOLD, 'WAIT: x']\n", "a: 1\r\nlessons:   # mine\r\n  notFailures:\r\n  - HOLD\r\n  - \"WAIT: x\"\r\n"];
  check("settings: the list is read in the usual spellings", spellings.every((t) => (config(t), JSON.stringify(readNotFailures(ws)) === '["HOLD","WAIT: x"]')), spellings.map((t) => (config(t), readNotFailures(ws))));
  const none = ["{}\n", "", "lessons:\n", "lessons:\n  notFailures:\n", "lessons:\n  notFailures: HOLD\n", "lessons: [\n", "lessons:\n  notFailures:\n    - 42\n    - {\n"];
  check("settings: none, an empty or a broken one gives no entry", none.every((t) => (config(t), readNotFailures(ws).length === 0)) && readNotFailures(path.join(ws, "nowhere")).length === 0);

  const many = Array.from({ length: 10_000 }, (_, i) => `HOLD ${i}`);
  config(`lessons:\n  notFailures:\n${many.map((x) => `    - ${x}\n`).join("")}`);
  check("settings: only the first 200 entries are used, and the check says so", readNotFailures(ws).length === 200 && notFailuresProblems(many).length === 1 && /first 200/.test(notFailuresProblems(many)[0]) && notFailuresProblems(many.slice(0, 200)).length === 0);

  const file = path.join(ws, "transcript.jsonl");
  fs.writeFileSync(file, `${transcript}\n`);
  config("lessons:\n  notFailures:\n    - 42\n    - HOLD\n");
  const kept = collectFacts(ws, { sessionId: "with-list", transcriptPath: file });
  check("the hook's record uses the workspace's list, a broken entry apart", kept?.errors.length === 2 && kept.tools.Bash === 3, kept);
  config("lessons: [\n");
  check("the hook's record is written with broken settings too", collectFacts(ws, { sessionId: "broken", transcriptPath: file })?.errors.length === 3);

  // Records from before keep their names and count beside the new ones.
  const old = { v: 1, at: new Date().toISOString(), session: "old", errors: [{ tool: "Bash", sig: "Exit code N: OK: CPU N%", n: 2 }] };
  fs.mkdirSync(factsDir(ws, "old"), { recursive: true });
  const oldFile = path.join(factsDir(ws, "old"), "facts.jsonl");
  fs.writeFileSync(oldFile, `${JSON.stringify(old)}\n`);
  const sum = aggregateFacts(listFacts(ws));
  check("an old name is counted beside the new ones, and its record stays", sum.sessions === 3 && sum.errors.some((x) => x.sig === old.errors[0].sig && x.n === 2) && sum.errors.some((x) => x.sig === all[2] && x.sessions === 2) && fs.readFileSync(oldFile, "utf8") === `${JSON.stringify(old)}\n`, sum.errors);
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

// --- Codex's heading above the message of a failed script is no reason
{
  const codex = (message) => signature(`Script error:\n${message}`);
  check("a message below Codex's heading names the failure", /apply_patch verification failed/.test(codex("apply_patch verification failed: T-0118")), codex("apply_patch verification failed: T-0118"));
  check("an error line below it does too", /Error: made up/.test(codex("one step\nError: made up")), codex("one step\nError: made up"));
}

names("a message below a first line that is only a heading", "Error:\nodd message", "Error: odd message");
for (const heading of ["Error: Incorrect API key provided:", "Error: wrong pin:", "Error: this token was refused:", "Error: enter password (hidden):"]) {
  for (const end of ["\n", "\r\n", "\n\n"]) names(`the line below ${JSON.stringify(heading + end)} can be the value, so it stays out`, `${heading}${end}harmless-value-one`, heading);
}
for (const heading of ["wrong pin:", "API key in use:", "enter password (hidden):"]) for (const below of ["harmless-value-one", "Error: harmless-value-one"]) {
  const got = signature(`\x1b[31m${heading}\x1b[0m\n${below}`);
  check(`name: a value below ${JSON.stringify(heading)} in colours stays out (${below.slice(0, 5)})`, got === heading, got);
}
for (const heading of ["Error: connection string:", "Error: license key:", `Error: the API key from /srv/${"folder/".repeat(20)}settings:`]) {
  const got = signature(`${heading}\nharmless-value-one`);
  check(`name: a sentence that ends in a colon stays alone: ${heading.slice(0, 30)}`, got.startsWith("Error: ") && !got.includes("harmless"), got);
}
names("the same in colours", "\x1b[31mError:\x1b[0m\r\n\x1b[31modd message\x1b[0m", "Error: odd message");
for (const heading of ["Incorrect API key provided:", "Enter your pin:"]) {
  for (const [how, text] of [["plain", heading], ["in colours", `\x1b[31m${heading}\x1b[0m`], ["with a colour code below", `${heading}\n\x1b[0m`]]) names(`no error word, ${how}: the line below ${JSON.stringify(heading)} stays out`, `${text}\nharmless-value-one`, heading);
}
names("a sentence in colours stays alone, whatever it asks for", "\x1b[31mConnection string:\x1b[0m\nharmless-value-one", "Connection string:");
names("a sentence of other letters is no single word", "\u041a\u043b\u044e\u0447 Error:\nharmless-value-one", "\u041a\u043b\u044e\u0447 Error:");
names("a sign before the single word", "\u2716 Error:\nodd message", "\u2716 Error: odd message");
names("a colour code alone below a sentence", "Error in line:\n\x1b[0m\nharmless-value-one", "Error in line:");
names("a colour code alone above a sentence", "\x1b[0m\nError in line:\nharmless-value-one", "Error in line:");
names("a progress line keeps its text", "step 1\rstep 2 stopped\nmore", "step N step N stopped");
for (const text of ["\x1b[31m\nConnection string:", "Connection string:\n\x1b[0m", "\x1b[31m\nConnection string:\n\x1b[0m"]) names(`a colour code alone on a line counts too: ${JSON.stringify(text)}`, `${text}\nharmless-value-one`, "Connection string:");
names("a heading further down is taken as it is", "Exit code 1\nstart\nError:\nodd message", "Exit code N: Error:");

// --- cost: this runs in a hook
const SHAPES = { "short lines": "a b\n", "blank lines": "\n", "one line": "a error (b ", "words of errors": "no error\n", "an npm block": "npm error 404 x\n", "digits": "0 ", "colour codes": "\x1b[", "carriage returns": "abcd\r", "one long word": "a", "near misses": "Errorx cannot-fail 0 error x: (\n" };
for (const [name, piece] of Object.entries(SHAPES)) {
  const cost = scaling(signature, (n) => piece.repeat(n / piece.length), 1 << 15, 5);
  check(`cost: ${name} scales linearly (${cost.text})`, cost.linear);
}
for (const piece of ["HOLD ", "HOLD\t\n", "xHOLD", "   HOLDS\n"]) {
  const cost = scaling((t) => isNoFailure(t, null, ["HOLD"]), (n) => `x${piece.replace("HOLD\t", "HOLDS\t").repeat(n / piece.length)}`, 1 << 15, 5);
  check(`cost: the list against ${JSON.stringify(piece)} scales linearly (${cost.text})`, cost.linear);
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
