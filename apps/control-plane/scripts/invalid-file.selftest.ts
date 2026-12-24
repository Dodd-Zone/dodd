// How a page names what is wrong with a settings, module, job or pack file (lib/format/invalid-file.ts): the names of settings, and never a value.
// The messages are made by the readers themselves, from files with a made-up value in them.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { discoverJobs, listModules, loadWorkspaceConfig, moduleContributions } from "@dodd/jobs";
import { parsePackManifest, parsePacksLock } from "@dodd/core-lib/pack-host";
import { definitionProblem, invalidInWords, refusalInWords, settingsProblem, withoutContent } from "../lib/format/invalid-file";

const VALUE = "made-up-value";
const SPACE = " A space may be missing after the colon.";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-invalid-file-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const put = (rel: string, text: string) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
let made = 0;
/** What is said about a module file with this text. */
function module(text: string): string {
  const modules = `m${++made}`;
  put(`${modules}/notes/dodd.module.yaml`, text);
  const [error] = listModules([path.join(root, modules)], { coreVersion: "0.65.0" }).errors;
  assert.ok(error, text);
  const { words } = definitionProblem(error);
  assert.ok(!words.includes(VALUE), words);
  return words;
}
/** What is said about a dodd.config.yaml with this text. */
function settings(text: string): string {
  const { error } = loadWorkspaceConfig(root, put(`c${++made}/dodd.config.yaml`, text));
  assert.ok(error, text);
  const words = settingsProblem(error);
  assert.ok(!words.includes(VALUE), words);
  return words;
}

test("a name ends at a colon", () => {
  assert.equal(module(`name: notes\nrequires: { token:${VALUE} }\n`), `"token" is no setting that this core knows.${SPACE}`);
  assert.equal(settings(`identity: { token:${VALUE} }\n`), `"token" is no setting that this core knows.${SPACE}`);
  assert.equal(settings(`identity: { other: 1, token:${VALUE} }\n`), `"other", "token" are no settings that this core knows.${SPACE}`);
  assert.equal(settings("identity: { other: 1 }\n"), '"other" is no setting that this core knows.');
  assert.match(settings(`jobs: { token:${VALUE} }\n`), /^"jobs\.token" .*\. A space may be missing after the colon\.$/, "the place of a setting");
  assert.match(settings(`jobs: { token:${VALUE} and more }\n`), /^"jobs\.token" /, "with a space in it");
});

test("a name that is none is not shown", () => {
  for (const name of [`${VALUE}/x`, `a b ${VALUE}`, `${VALUE}=`, VALUE.repeat(6), `a", "${VALUE}!`]) {
    assert.match(settings(`identity:\n  ${JSON.stringify(name)}: 1\n`), /a name that can't be shown/i, name);
    assert.doesNotMatch(settings(`jobs:\n  ${JSON.stringify(name)}: 1\n`), /undefined/, name);
  }
  assert.equal(invalidInWords(`Invalid C:/x/dodd.config.yaml:\n  - ${VALUE} ${VALUE}`), "A setting is not valid.", "nor a line of no known form");
});

test("what the parser quotes", () => {
  for (const value of [`*${VALUE}`, `"\\q${VALUE}"`, `"${VALUE}" ${VALUE}`, `"${VALUE}`, `[${VALUE}`]) {
    assert.match(module(`name: notes\nrequires:\n  token: ${value}\n`), /^It is not valid YAML|^"/, value);
    assert.match(settings(`identity:\n  token: ${value}\n`), /^It is not valid YAML|^"/, value);
  }
  assert.match(settingsProblem("Cannot read C:\\x\\dodd.config.yaml: EACCES: permission denied, open 'C:\\x\\dodd.config.yaml'"), /^EACCES: permission denied/, "the system's own words stay");
  assert.equal(settingsProblem(`Cannot read /x/dodd.config.yaml: Anything new: ${VALUE}`), "It is not valid YAML.");
});

test("a change that is refused", () => {
  assert.equal(refusalInWords(`Refusing to edit C:\\x\\dodd.config.yaml: it does not parse (Missing closing "quote at line 2, column 5:\n\n  token: "${VALUE}\n)`), "dodd.config.yaml is not changed, because it can't be used. Correct it first. It is not valid YAML at line 2, column 5.");
  assert.equal(refusalInWords("Refusing to write /x/dodd.config.yaml: the change would make it invalid:\n  - jobs.a.enabled: Invalid input: expected boolean, received string"), 'dodd.config.yaml is not changed, because it would not be valid any more. "jobs.a.enabled" has to be true or false, and it is a text.');
  assert.equal(refusalInWords(`Unresolved alias (the anchor must be set before the alias): ${VALUE}`), "dodd.config.yaml is not changed, because it can't be used. Correct it first. It is not valid YAML.");
  assert.equal(refusalInWords(`Expected YAML collection at jobs. Remaining path: ${VALUE}`), 'dodd.config.yaml is not changed, because "jobs" is not a group of settings in it.');
  assert.equal(refusalInWords("Refusing to edit C:\\x\\dodd.config.yaml: its top level is not a mapping"), "dodd.config.yaml is not changed, because it can't be used. Correct it first. It has to be a group of settings.");
  assert.equal(refusalInWords("The note was changed elsewhere in the meantime."), null);
});

test("the parts of a module", () => {
  const said = (contributes: unknown) => moduleContributions({ name: "notes", manifest: { contributes } as never }).problems.map((p) => withoutContent(p.message));
  const all = said({ [`token:${VALUE}`]: null, inbound: [{ id: "a", label: "A", reader: "rows-file", [`token:${VALUE}`]: null }, { [`${VALUE}/x`]: 1 }], overview: 1 });
  assert.ok(!JSON.stringify(all).includes(VALUE), JSON.stringify(all));
  assert.match(all[0]!, /^notes: unknown contribution "token" \(known: [\w, ]+\)\. A space may be missing after the colon\.$/);
  assert.match(all[1]!, /^notes: contributes\.inbound\[0\]: .*"token" is no setting that this core knows/);
  assert.match(all[2]!, /^notes: contributes\.inbound\[1\]: "id" is missing; /);
  assert.equal(all[3], "notes: contributes.overview must be a list");
  assert.equal(module(`name: notes\nrequires: { core: ${VALUE} }\n`), `module 'notes': requires.core is not a range of versions, like ">=0.65.0".`);
  assert.match(module("name: notes\nrequires: { core: \">=9.0.0\" }\n"), /^module 'notes' needs core >=9\.0\.0, this core is 0\.65\.0/);
  assert.match(module("name: other\n"), /^module folder 'notes' does not match its manifest name 'other'$/);
});

test("a page or a service that its pack doesn't name", () => {
  const ws = path.join(root, "gate");
  put("gate/packs/acme/dodd.pack.yaml", 'schema: dodd.pack/1\nid: acme\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=0.41.0 <9.0.0" }\n');
  const list = (kind: string, ids: string[]) => {
    put("gate/packs/acme/modules/acme/dodd.module.yaml", `name: acme\ncontributes:\n  ${kind}:\n${ids.map((id) => `    - { id: ${JSON.stringify(id)}, label: S, start: x }\n`).join("")}`);
    const { errors } = listModules([path.join(ws, "packs/acme/modules")], { coreVersion: "0.65.0", workspaceRoot: ws, coreRoot: null });
    assert.equal(errors.length, ids.length, JSON.stringify(errors));
    return errors.map(definitionProblem);
  };
  for (const [kind, one] of [["pages", "page"], ["services", "service"]] as const) {
    const [named, ...odd] = list(kind, ["start", `token:${VALUE} x`, `a/${VALUE}`, `a\n${VALUE}'\nb`, `x' is not a ${one} contribution in dodd.pack.yaml; ${VALUE}`]);
    assert.deepEqual(named, { job: `module:acme ${one} 'start'`, file: false, words: `module 'acme' in pack 'acme': ${one} 'start' is not a ${one} contribution in dodd.pack.yaml; it is not loaded` });
    for (const said of odd) assert.deepEqual(said, { job: `module:acme: a ${one} whose id can't be shown`, file: false, words: `module 'acme' in pack 'acme': a ${one} whose id can't be shown is not a ${one} contribution in dodd.pack.yaml; it is not loaded` });
  }
});

test("a job in the wrong place", () => {
  const heading = "Invalid job definition at C:/x/config.yaml:\n  - ";
  assert.equal(definitionProblem({ job: "a", message: `${heading}folder 'a' does not match the job name 'b'` }).words, "Folder 'a' does not match the job name 'b'.");
  assert.equal(definitionProblem({ job: "a", message: `${heading}folder 'a' does not match the job name 'token:${VALUE}'` }).words, "Folder 'a' does not match the job name, which can't be shown.");
  assert.equal(definitionProblem({ job: "a", message: `${heading}exec cwd does not exist: C:/x/${VALUE}` }).words, "The folder in exec.cwd is not there.");
  assert.equal(definitionProblem({ job: "a", message: `${heading}runner: claude needs C:/x/prompt.md` }).words, "A job of claude needs a prompt.md beside this file.");
  assert.equal(definitionProblem({ job: "a", message: `${heading}exec script does not exist: C:/x/${VALUE}` }).words, "The script that exec.args names is not there.");
});

test("a job with a text of several lines", () => {
  // Made by the reader itself: a typed message has one line only.
  const job = (text: string) => {
    const jobs = `j${++made}`;
    put(`${jobs}/digest/config.yaml`, text);
    const [error] = discoverJobs(path.join(root, jobs), { codeRoot: root }).errors;
    assert.ok(error, text);
    const { words } = definitionProblem(error);
    assert.ok(!/made-up|value/.test(words), words);
    return words;
  };
  const good = "name: digest\ndisplay: { name: Digest, label: DI, color: \"#64748b\" }\ndescription: Made up.\nfrequency: daily\ntimezone: Europe/London\nrunner: node\nmodel: none\noutput: a.md\n";
  const args = (text: string) => `${good}exec: { command: node, base: job, args: ["-e", ${JSON.stringify(text)}] }\n`;
  const script = "The script that exec.args names is not there.";
  assert.equal(job(args(`const options = {\n  password: "${VALUE}",\n};`)), script);
  assert.equal(job(args(`x:\n  - token: ${VALUE}\n  - name: runner: claude ${VALUE}`)), script, "lines that begin like an answer");
  assert.equal(job(`${good}exec: { command: node, base: job, args: [run.mjs], cwd: "a\\ntoken: ${VALUE}" }\n`), "The folder in exec.cwd is not there.");
  assert.match(job(`${good.replace("name: digest", `name: |\n  my ${VALUE}`)}exec: { command: node, base: job, args: [config.yaml] }\n`), /^Folder 'digest' does not match the job name, which can't be shown\.$/);
  assert.match(settings(`jobs:\n  "a\\npassword: ${VALUE}\\nb": 1\n`), /^A setting is not valid\.|^"jobs/, "a name of several lines");
  assert.equal(invalidInWords(`Invalid job config at C:/x/config.yaml:\n  - a: a new rule about ${VALUE}`), '"a" is not valid.');
});

test("the schemas' own rules are all known", () => {
  // A rule that is worded anew is still said, only shorter; this finds it.
  const from = (file: string) => fs.readFileSync(new URL(`../../../packages/job-config/src/${file}`, import.meta.url), "utf8");
  const rules = ["schema.ts", "modules.ts", "workspace-config.ts"].flatMap((file) => [...from(file).matchAll(/(?:\.regex\(\/.*?\/, |\.refine\([^"\n]*?(?:\n\s*)?|message:\s+)(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/g)].map((m) => (m[1] ?? m[2])!)).filter((rule) => rule.length > 8);
  assert.ok(rules.length >= 15, String(rules.length));
  for (const rule of rules) assert.match(invalidInWords(`Invalid job config at C:/x/config.yaml:\n  - key: ${rule}`)!, /^"key": /, rule);
});

test("the check of a pack", () => {
  const base = 'schema: dodd.pack/1\nid: p\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=0.50.0" }\n';
  for (const tail of [`contributions:\n  - { token:${VALUE} }\n`, `dependencies:\n  required: { token:${VALUE} }\n`, `config:\n  scope: project\n  fields: { token:${VALUE} and more }\n`, `issues: *${VALUE}\n`, `token:${VALUE}: 1\n`]) {
    const message = `pack manifest is invalid (${parsePackManifest(base + tail).errors.map((e: { path: string; message: string }) => `${e.path}: ${e.message}`).join("; ")})`;
    const { file, words } = definitionProblem({ job: "pack:p", message });
    assert.ok(!words.includes(VALUE), `${tail}: ${words}`);
    assert.match(file ? words : words.replace(/^pack manifest is invalid/, "It is"), /^It is/, "in the words of the check");
  }
  const check = (errors: { path: string; message: string }[], said = (list: string) => `pack manifest is invalid (${list})`) => withoutContent(said(errors.map((e) => `${e.path}: ${e.message}`).join("; ")));
  const pack = (tail: string, from = base) => check(parsePackManifest(from + tail).errors);
  assert.equal(pack("", base.replace('">=0.50.0"', VALUE)), 'pack manifest is invalid ($.host.core: not a range of versions, like ">=0.65.0")');
  assert.equal(pack(`dependencies:\n  required: { acme: ${VALUE} }\n`), 'pack manifest is invalid ($.dependencies.required.acme: not a range of versions, like ">=0.65.0")');
  for (const name of [`token=${VALUE}`, `my token:${VALUE}`, `"x: must be ${VALUE}"`, `"x; $.y: must be ${VALUE}!"`]) {
    assert.match(pack(`dependencies:\n  required: { ${name}: 1 }\n`), /^pack manifest is invalid \(\$\.dependencies\.required.*: (not a pack id|it is not valid)/, name);
    assert.ok(!pack(`config:\n  scope: project\n  fields: { ${name}: 1 }\n`).includes(VALUE), name);
  }
  assert.ok(!pack(`config:\n  scope: project\n  fields: { a: { type: ${VALUE}, default: 1 } }\n`).includes(VALUE));
  assert.ok(!pack(`contributions:\n  - { id: a, type: job, entry: ${VALUE}, needs: [${VALUE}, ${VALUE}] }\n  - { id: ${VALUE}, type: job, entry: ${VALUE} }\n  - { id: ${VALUE}, type: page }\n`).includes(VALUE));
  const lock = (text: string) => check(parsePacksLock(text).errors, (list) => `dodd.packs.lock.json is invalid: ${list} Pack identity cannot be checked, so no pack folder is loaded.`);
  assert.equal(lock(`{ "schema": ${VALUE} }`), "dodd.packs.lock.json is invalid: $: lock is not valid JSON. Pack identity cannot be checked, so no pack folder is loaded.");
  assert.equal(lock(`{ "schema": "dodd.packs.lock/2", "packs": { "my token:${VALUE}": 1 } }`), "dodd.packs.lock.json is invalid: $.packs: not a pack id. Pack identity cannot be checked, so no pack folder is loaded.");
  assert.equal(check([{ path: "$", message: "cannot read lock: EACCES" }], (list) => `dodd.packs.lock.json is invalid: ${list}`), "dodd.packs.lock.json is invalid: $: cannot read lock: EACCES");
  assert.match(lock(`{ "schema": "dodd.packs.lock/2", "packs": { "acme": { "version": "1.0.0", "source": "${VALUE}", "origin": "release" } } }`), /\$\.packs\.acme\.source: it is not a trusted source/);
  assert.equal(withoutContent("$.config.scope: scope must be one of project"), "$.config.scope: scope must be one of project");
});
