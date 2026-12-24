// Pins the v0.61 status tone in the CSS of every page (design review S5): late and overdue are amber, never coral.
//   node --import tsx scripts/status-tones.selftest.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const styles = new URL("../app/styles/", import.meta.url);
const LATE_IN_CORAL = /\b(late|overdue)\b[^{}]*\{[^}]*--(danger|dodd-color-coral)/;

assert.match(".tk-late { color: var(--danger); }", LATE_IN_CORAL, "the rule finds what it looks for");
// Not system.css: its .pulse-late is the tone "danger" of a source that has stopped (components/pulse/HealthSources.tsx), not a date that has passed.
const files = readdirSync(styles).filter((name) => name.endsWith(".css") && name !== "system.css");
assert.ok(files.length > 10);
for (const name of files) assert.doesNotMatch(readFileSync(new URL(name, styles), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""), LATE_IN_CORAL, name);
console.log(`status tones selftest: ${files.length} files passed`);
