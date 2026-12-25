// No self-test compares a page element with assert.equal or its kin: when one fails, Node prints both sides,
// and printing an element with its whole window can take all the memory of the machine.
// Write assert.ok(a === b, "what was expected"). A helper that returns an element is not seen here.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import parser from "@typescript-eslint/parser";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const COMPARES = /^(?:not)?(?:deep)?(?:strict)?equal$/i;

type Node = { type: string; [key: string]: unknown };
const named = (node: unknown) => (node as { name?: string } | undefined)?.name;

/** `document.activeElement`, `x.querySelector(…)`, or an array that holds one. */
function isElement(node: Node): boolean {
  if (node.type === "TSNonNullExpression" || node.type === "TSAsExpression" || node.type === "ChainExpression") return isElement(node.expression as Node);
  if (node.type === "ArrayExpression") return (node.elements as (Node | null)[]).some((one) => one !== null && isElement(one));
  if (node.type === "MemberExpression") return named(node.property) === "activeElement";
  if (node.type !== "CallExpression") return false;
  return ["querySelector", "getElementById", "closest"].includes(named((node.callee as Node).property) ?? "");
}

function found(code: string): number[] {
  const lines: number[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof (value as Node).type !== "string") return;
    const node = value as Node;
    const callee = node.callee as Node | undefined;
    if (node.type === "CallExpression" && named(callee?.object) === "assert" && COMPARES.test(named(callee?.property) ?? "")) {
      if ((node.arguments as Node[]).slice(0, 2).some(isElement)) lines.push((node.loc as { start: { line: number } }).start.line);
    }
    Object.values(node).forEach(visit);
  };
  visit(parser.parse(code, { loc: true, range: true }));
  return lines;
}

test("the check sees an element compared, and not what is read from one", () => {
  const bad = ['assert.equal(document.activeElement, tab)', 'assert.strictEqual(a.querySelector("b"), null)', 'assert.deepEqual([0, x.getElementById("i")], [0, y])'];
  for (const code of bad) assert.deepEqual(found(code), [1], code);
  const fine = ['assert.equal(document.activeElement!.textContent, "a")', 'assert.ok(document.activeElement === tab)', 'assert.equal(press(x.getElementById("i")), false)'];
  for (const code of fine) assert.deepEqual(found(code), [], code);
});

test("no self-test compares page elements with assert.equal", () => {
  const files = execFileSync("git", ["ls-files", "*.selftest.ts", "*.selftest.tsx", "*.selftest.mjs", "*.selftest.js"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  assert.ok(files.length > 100, `only ${files.length} self-tests found`);
  const bad = files.flatMap((file) => found(fs.readFileSync(path.join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));
  assert.deepEqual(bad, [], "use assert.ok(a === b, \"what was expected\")");
});
