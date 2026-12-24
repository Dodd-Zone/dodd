// Self-test: one name for each thing on the pages. A word that was replaced doesn't come back in a text of the pages: string, template or JSX.
// Comments, addresses and names in code are free. A frame of the design that has the old word wins: such a word is not in this list.
// Run: node --import tsx scripts/one-name.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import ts from "typescript";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const APP = "apps/control-plane";
const INSTEAD: [old: RegExp, now: string][] = [
  [/^\s*Try again\s*$/, "Retry, on a button"],
  [/\b(?:this|This) PC\b/, "this computer"],
  [/suggested lesson/i, "lesson candidate"],
  [/^Do it on$|\bplanned day\b|\bto do it on\b/, "Planned for"],
  [/upgrade blockers/, "update"],
  [/dashboard (?:does not|doesn't) answer|dashboard could not be reached/i, "The dashboard did not answer."],
  [/^HTTP $|\(HTTP $|answered with error/, "The dashboard answered with an error (500)."],
  [/does not exist any more|This \w+ no longer exists/, "is not there any more"],
  [/\d ?[KM]iB\b|^ ?[KM]iB\b/, "KB, MB"],
  [/\w(?<!http)\(s\)/, "the real singular or plural"],
  [/ran degraded —|process cleanup not verified/, "ran, check the result; some processes may still be running"],
  [/^Destinations$/, "Main menu"],
  [/^exit $/, "exit code"],
];
/** The old pages of Review, and dead code: they go or change with the pages of Review. */
const LATER = new Set(["components/library/LessonApproval.tsx", "lib/activation-view.ts", "lib/review-queue.ts", "lib/decision-answer.ts"].map((name) => `${APP}/${name}`));

/** Every text of a file, without comments: strings, the pieces of templates, and what stands between tags. */
function texts(file: string, code: string): string[] {
  const all: string[] = [];
  const look = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)) all.push(node.text);
    ts.forEachChild(node, look);
  };
  look(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return all;
}
const wrong = (file: string, code: string) => texts(file, code).flatMap((text) => INSTEAD.filter(([old]) => old.test(text)).map(([, now]) => `${file}: "${text.trim().slice(0, 90)}" → ${now}`));

test("a replaced word is found in a string, a template and between tags, and not in a comment", () => {
  assert.equal(wrong("a.tsx", 'const a = "This PC"; const b = `exit ${1}`; const c = <b>\n  Try again\n</b>;').length, 3);
  assert.deepEqual(wrong("a.tsx", '// this PC\nconst a = "Try again in a moment."; const b = "exit code 1";'), []);
});

test("no text of the pages has a replaced word", () => {
  const files = [`${APP}/app`, `${APP}/components`, `${APP}/lib`, "packages/ui/src"].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((name) => `${dir}/${name.replaceAll("\\", "/")}`)).filter((name) => /(?<!\.selftest)\.tsx?$/.test(name));
  assert.ok(files.length > 300, "the files are read");
  assert.deepEqual(files.filter((name) => !LATER.has(name)).flatMap((name) => wrong(name, fs.readFileSync(path.join(ROOT, name), "utf8"))), []);
});
