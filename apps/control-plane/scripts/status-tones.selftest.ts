// Pins the v0.61 status-tone fixes in the CSS (design review S5 and N2): late and overdue are amber
// (--warn) everywhere, never coral, and the Week columns use the tile radius with no tint on Overdue.
//   node --import tsx scripts/status-tones.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The merged declarations of every top-level rule in `file` whose selector list includes `selector`. */
function decls(file: string, selector: string): Record<string, string> {
  const css = read(`../app/styles/${file}`);
  const out: Record<string, string> = {};
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{") {
      if (depth === 0) {
        const head = css.slice(start, i).trim();
        const end = css.indexOf("}", i);
        const hit = !head.startsWith("@") && head.split(",").map((s) => s.trim().replace(/\s+/g, " ")).includes(selector);
        if (hit) for (const d of css.slice(i + 1, end).split(";")) {
          const m = d.match(/^\s*([\w-]+)\s*:\s*(.+?)\s*$/s);
          if (m) out[m[1]] = m[2].replace(/\s+/g, " ");
        }
      }
      depth++;
    } else if (css[i] === "}") {
      depth--;
      if (depth === 0) start = i + 1;
    }
  }
  return out;
}

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try { fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (err) { failed.push(name); console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 8).join("\n")}`); }
};

check("late and overdue are amber, never coral", () => {
  const late = decls("status.css", '.badge-due[data-tone="late"]');
  assert.equal(late["--c"], "var(--warn)");
  assert.equal(late["--t"], "var(--warn-weak)");
  assert.equal(decls("tasks.css", ".tk-late").color, "var(--warn)");
  assert.equal(decls("tasks.css", ".tk-reg-due[data-late]").color, "var(--warn)");
  assert.match(decls("tasks.css", '.wk-col[data-kind="overdue"]')["border-color"], /var\(--warn\)/);
  assert.equal(decls("tasks.css", '.wk-col[data-kind="overdue"] .wk-col-h').color, "var(--warn)");
  for (const f of ["status.css", "tasks.css"]) assert.doesNotMatch(read(`../app/styles/${f}`), /(late|overdue)[^{}]*\{[^}]*--danger/, f);
});

check("Week columns use the tile radius; Overdue has an edge and no tint", () => {
  assert.equal(decls("tasks.css", ".wk-col")["border-radius"], "var(--radius-tile)");
  assert.equal(decls("tasks.css", '.wk-col[data-kind="overdue"]').background, undefined);
});

console.log(`status tones selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
