// Self-test: a problem reads as one plain sentence, with a tool's or a validator's own words kept for a Details fold
// (lib/format/plain-problem.ts; design review S3, V60-20).
// Run: node --import tsx scripts/plain-problem.selftest.ts
import assert from "node:assert/strict";
import { plainProblem } from "../lib/format/plain-problem";

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err)}`);
  }
};

const FALLBACK = "GitHub returned an error.";

check("a prose first sentence leads; the tool's text after it goes to the fold", () => {
  const raw = "3 of 3 GitHub searches failed, so this list is incomplete. First: graphql review-requested: gh exit 4: To get started with GitHub CLI, please run: gh auth login";
  const p = plainProblem(raw, FALLBACK);
  assert.equal(p.lead, "3 of 3 GitHub searches failed, so this list is incomplete.");
  assert.equal(p.detail, raw.slice(p.lead.length + 1));
});

check("a tool's own message never leads: the fallback does, with the whole text folded", () => {
  const raw = "gh exit 4: To get started with GitHub CLI, please run: gh auth login";
  assert.deepEqual(plainProblem(raw, FALLBACK), { lead: FALLBACK, detail: raw });
});

check("a plain one-sentence message is kept whole, with nothing to fold", () => {
  assert.deepEqual(plainProblem("The GitHub CLI is not signed in.", FALLBACK), { lead: "The GitHub CLI is not signed in." });
});

check("the pack validator's undeclared-job message becomes a sentence naming the job and pack", () => {
  const raw = "module 'fx-notes' in pack 'fx-notes-pack': job 'notes-stray' is not a job contribution in dodd.pack.yaml; it is not loaded";
  assert.deepEqual(plainProblem(raw, FALLBACK), { lead: "Job notes-stray in fx-notes-pack is not loaded: its pack does not declare it.", detail: raw });
});

check("an optional page whose pack is missing becomes a sentence", () => {
  const raw = "module 'fx-notes': page 'charts' is off: optional pack 'fx-charts' is not installed";
  assert.equal(plainProblem(raw, FALLBACK).lead, "Page charts is off until fx-charts is installed.");
});

check("an empty message gets the fallback alone", () => {
  assert.deepEqual(plainProblem("  ", FALLBACK), { lead: FALLBACK });
});

console.log(`\nplain problem selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
