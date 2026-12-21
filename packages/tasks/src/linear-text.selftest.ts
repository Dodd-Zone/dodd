// The mission title in the brief is read by linear-time text handling and is the same as the former
// pattern gave, on random README heads. The scaling cost of that handling is checked in
// core-lib's linear-text selftest.
//
//   pnpm --filter @dodd/tasks selftest
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeMissions } from "./brief.ts";

const root = fs.mkdtempSync(join(tmpdir(), "dodd-brief-title-"));
const contentDir = join(root, "content");
const missions = join(contentDir, "missions");
let seed = 20261222;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const PIECES = ["title:", "title: ", "status: active\n", "status:active\r\n", "\n", "\r\n", " ", "  ", "\t", "\"", "'", "a b", "Plan", "#", "# Heading\n", "x ", "\u2028", "---\n"];
const formerTitle = (head: string, slug: string) => head.match(/^title:\s*["']?(.+?)["']?\s*$/m)?.[1] ?? head.match(/^#\s+(.+)$/m)?.[1] ?? slug;

try {
  fs.mkdirSync(missions, { recursive: true });
  let compared = 0;
  const cases: { slug: string; head: string }[] = [];
  for (let n = 0; n < 400; n++) {
    let body = "status: active\n";
    for (let k = (rand() * 10) | 0; k >= 0; k--) body += PIECES[(rand() * PIECES.length) | 0];
    cases.push({ slug: `m${n}`, head: `---\n${body}` });
  }
  cases.push({ slug: "plain", head: "---\nstatus: active\ntitle: A  plan   with spaces  \n---\n" }, { slug: "quoted", head: "---\nstatus: active\ntitle: \"Quoted title\"\n---\n" });
  for (const c of cases) {
    fs.mkdirSync(join(missions, c.slug), { recursive: true });
    fs.writeFileSync(join(missions, c.slug, "README.md"), c.head);
  }
  const found = new Map(activeMissions(contentDir).map((m) => [m.slug, m.title]));
  for (const c of cases) {
    if (!found.has(c.slug)) continue; // not active
    assert.equal(found.get(c.slug), formerTitle(c.head.slice(0, 1500), c.slug), JSON.stringify(c.head));
    compared++;
  }
  assert.ok(compared > 100, `only ${compared} active missions compared`);
  assert.equal(found.get("plain"), "A  plan   with spaces", "blanks between words stay");
  assert.equal(found.get("quoted"), "Quoted title");
  console.log(`PASS brief titles equal the former pattern's on ${compared} random READMEs`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
