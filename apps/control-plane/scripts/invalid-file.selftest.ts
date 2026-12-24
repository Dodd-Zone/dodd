// How a page names what is wrong with a settings, module, job or pack file (lib/format/invalid-file.ts): the names of settings, and never a value.
// The messages are made by the readers themselves, from files with a made-up value in them.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { listModules, loadWorkspaceConfig, moduleContributions } from "@dodd/jobs";
import { parsePackManifest } from "@dodd/core-lib/pack-host";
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

test("a job in the wrong place", () => {
  const heading = "Invalid job definition at C:/x/config.yaml:\n  - ";
  assert.equal(definitionProblem({ job: "a", message: `${heading}folder 'a' does not match the job name 'b'` }).words, "Folder 'a' does not match the job name 'b'.");
  assert.equal(definitionProblem({ job: "a", message: `${heading}exec script does not exist: C:/x/run.mjs` }).words, "Exec script does not exist: C:/x/run.mjs.");
});

test("the check of a pack", () => {
  const base = 'schema: dodd.pack/1\nid: p\nversion: 1.0.0\npackApi: 1\nhost: { core: ">=0.50.0" }\n';
  for (const tail of [`contributions:\n  - { token:${VALUE} }\n`, `dependencies:\n  required: { token:${VALUE} }\n`, `config:\n  scope: project\n  fields: { token:${VALUE} and more }\n`, `issues: *${VALUE}\n`, `token:${VALUE}: 1\n`]) {
    const message = `pack manifest is invalid (${parsePackManifest(base + tail).errors.map((e: { path: string; message: string }) => `${e.path}: ${e.message}`).join("; ")})`;
    const { file, words } = definitionProblem({ job: "pack:p", message });
    assert.ok(!words.includes(VALUE), `${tail}: ${words}`);
    assert.match(file ? words : words.replace(/^pack manifest is invalid/, "It is"), /^It is/, "in the words of the check");
  }
  assert.equal(withoutContent("$.config.scope: scope must be one of project"), "$.config.scope: scope must be one of project");
});
