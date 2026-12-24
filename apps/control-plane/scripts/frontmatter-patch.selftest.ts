// patchFrontmatter changes only the keys it is given.
//
//   pnpm --filter @dodd/control-plane selftest

import { patchFrontmatter } from "../lib/frontmatter-patch";

import { patchFrontmatter as patchKeys, stringifyFrontmatter } from "@dodd/core-lib/frontmatter";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}
const eq = (name: string, got: string, want: string) => check(name, got === want, JSON.stringify(got));

const upd = { reviewed: true, reviewed_at: "2026-11-06T10:00:00.000Z" };
const stamp = "'2026-11-06T10:00:00.000Z'";

// Existing keys: replaced in place, everything else untouched (odd quoting, order, comments).
eq(
  "existing keys are replaced in place",
  patchFrontmatter(`---\ntitle: "Quoted: x"\nreviewed: false\ndate: 2026-11-05\nreviewed_at: null\n# note\ntags: [b,  a]\n---\n\nBody  \n`, upd),
  `---\ntitle: "Quoted: x"\nreviewed: true\ndate: 2026-11-05\nreviewed_at: ${stamp}\n# note\ntags: [b,  a]\n---\n\nBody  \n`,
);

// Missing keys: inserted before the closing ---, in the order given.
eq(
  "missing keys are inserted before the closing ---",
  patchFrontmatter(`---\ntitle: x\ndate: 2026-11-05\n---\nBody\n`, upd),
  `---\ntitle: x\ndate: 2026-11-05\nreviewed: true\nreviewed_at: ${stamp}\n---\nBody\n`,
);

// One present, one missing.
eq(
  "one present, one missing",
  patchFrontmatter(`---\nreviewed: false\ntitle: x\n---\nB\n`, upd),
  `---\nreviewed: true\ntitle: x\nreviewed_at: ${stamp}\n---\nB\n`,
);

// CRLF stays CRLF, on replaced and inserted lines.
eq(
  "CRLF preserved when replacing",
  patchFrontmatter(`---\r\ntitle: x\r\nreviewed: false\r\n---\r\nBody\r\nline\r\n`, upd),
  `---\r\ntitle: x\r\nreviewed: true\r\nreviewed_at: ${stamp}\r\n---\r\nBody\r\nline\r\n`,
);
eq(
  "CRLF preserved when inserting",
  patchFrontmatter(`---\r\ntitle: x\r\n---\r\nBody\r\n`, upd),
  `---\r\ntitle: x\r\nreviewed: true\r\nreviewed_at: ${stamp}\r\n---\r\nBody\r\n`,
);

// Un-review writes false and null.
eq(
  "un-reviewing writes false and null",
  patchFrontmatter(`---\nreviewed: true\nreviewed_at: '2026-11-06T10:00:00.000Z'\n---\nB\n`, { reviewed: false, reviewed_at: null }),
  `---\nreviewed: false\nreviewed_at: null\n---\nB\n`,
);

// A nested key or a line in the body is not touched.
eq(
  "body and nested keys untouched",
  patchFrontmatter(`---\nmeta:\n  reviewed: no\n---\nreviewed: false\n---\n`, upd),
  `---\nmeta:\n  reviewed: no\nreviewed: true\nreviewed_at: ${stamp}\n---\nreviewed: false\n---\n`,
);

eq("empty frontmatter", patchFrontmatter(`---\n---\nB\n`, upd), `---\nreviewed: true\nreviewed_at: ${stamp}\n---\nB\n`);
eq("no frontmatter gets a block", patchFrontmatter(`Body\n`, upd), `---\nreviewed: true\nreviewed_at: ${stamp}\n---\nBody\n`);
eq("unterminated frontmatter is left alone", patchFrontmatter(`---\ntitle: x\nBody\n`, upd), `---\ntitle: x\nBody\n`);
eq("BOM kept", patchFrontmatter(`﻿---\ntitle: x\n---\nB\n`, upd), `﻿---\ntitle: x\nreviewed: true\nreviewed_at: ${stamp}\n---\nB\n`);

eq("list edits preserve untouched lines, fences and the body",
  patchKeys("\uFEFF---  \r\nlinks:\r\n- a\r\ntitle: T\n--- \r\n\nBody\r\n", { links: ["b"] }),
  "\uFEFF---  \r\nlinks:\r\n  - b\r\ntitle: T\n--- \r\n\nBody\r\n",
);

eq("JSON edits preserve large numbers and unrelated formatting",
  patchKeys('---json\n{ "external_id":9007199254740993, "reviewed":false, "nested":{"reviewed":false}, "escaped":"a\\\\b" }\n---\nB', { reviewed: true }),
  '---json\n{ "external_id":9007199254740993, "reviewed":true, "nested":{"reviewed":false}, "escaped":"a\\\\b" }\n---\nB');
const jsonInsert = patchKeys('---json\r\n{"external_id":9007199254740993}\r\n---\r\nB', upd);
eq("JSON carriage return between key and colon is retained",
  patchKeys('---json\n{"k"\r:1}\n---\nB', { k: 2 }), '---json\n{"k"\r:2}\n---\nB');
eq("JSON carriage return around property is retained",
  patchKeys('---json\n{\r"k":1\r}\n---\nB', { k: 2 }), '---json\n{\r"k":2\r}\n---\nB');
eq("JSON deletion removes duplicate keys without exposing old values",
  patchKeys('---json\n{"k":1,"id":9007199254740993,"k":2}\n---\nB', { k: undefined }), '---json\n{"id":9007199254740993}\n---\nB');
check("JSON insert preserves integer bytes, CRLF and body", jsonInsert.includes('"external_id":9007199254740993') && jsonInsert.endsWith('---\r\nB') && !/(?<!\r)\n/.test(jsonInsert));
const emptyJson = patchKeys('---json\n\n---\nB', { reviewed: true });
check("empty JSON header can be patched", emptyJson.includes('"reviewed": true') && emptyJson.endsWith('---\nB'));
eq("JSON duplicate key edits change the effective last value only",
  patchKeys('---json\n{"reviewed":false,"reviewed":null}\n---\nB', { reviewed: true }),
  '---json\n{"reviewed":false,"reviewed":true}\n---\nB');

// A header has a limit of 100,000 characters when written out: one above it is not edited, and no edit leads above it.
const saysOf = (write: () => unknown) => {
  try {
    write();
    return "written";
  } catch (e) {
    return (e as Error).message;
  }
};
const lists = `x0: &x0 [${Array(10).fill("a").join(", ")}]\n${[1, 2, 3, 4].map((i) => `x${i}: &x${i} [${Array(10).fill(`*x${i - 1}`).join(", ")}]\n`).join("")}`;
const nearly = "n".repeat(99_960);
for (const [name, raw] of [
  ["a YAML header above the limit", `---\ntitle: x\n${lists}---\nB\n`],
  ["a header above the limit that only the reader of tasks and lessons can read", `---\ntitle: !own x\nnote: ${"n".repeat(100_000)}\n---\nB\n`],
  ["a JSON header above the limit", `---json\n${JSON.stringify({ title: "x", note: "n".repeat(100_000) })}\n---\nB\n`],
  ["a YAML header that the edit leads above it", `---\ntitle: x\nnote: ${nearly}\n---\nB\n`],
  ["a JSON header that the edit leads above it", `---json\n${JSON.stringify({ title: "x", note: nearly })}\n---\nB\n`],
] as const) check(`${name} is refused`, /too large/.test(saysOf(() => patchFrontmatter(raw, upd))), saysOf(() => patchFrontmatter(raw, upd)));
check("a new header above the limit is not written", /too large/.test(saysOf(() => stringifyFrontmatter("B\n", { note: "n".repeat(100_000) }))));
eq("an edit just below the limit is written", patchFrontmatter(`---\nnote: ${nearly}\n---\nB\n`, { a: "b" }), `---\nnote: ${nearly}\na: 'b'\n---\nB\n`);
eq("a header that is broken YAML is still edited by its lines", patchFrontmatter(`---\ntitle: a: b\nreviewed: false\n---\nB\n`, { reviewed: true }), `---\ntitle: a: b\nreviewed: true\n---\nB\n`);

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
