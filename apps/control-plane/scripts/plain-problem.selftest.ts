// Self-test: a problem reads as one plain sentence, with a tool's or a validator's own words kept for a Details fold
// (lib/format/plain-problem.ts), and a failed Inbound source says why even with no error text (lib/format/source-failure.ts;
// design review S3, V60-20).
// Run: node --import tsx scripts/plain-problem.selftest.ts
import assert from "node:assert/strict";
import { plainProblem } from "../lib/format/plain-problem";
import { ago } from "../lib/format/display";
import { sourceFailure } from "../lib/format/source-failure";
import type { SourceResult } from "../lib/data/inbound";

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
  assert.deepEqual(plainProblem("upgrade.mjs --phase prepare exited 1", "It failed."), { lead: "It failed.", detail: "upgrade.mjs --phase prepare exited 1" });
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

check("a path, a URL, a token or an errno code never leads: the fallback does, with the text folded", () => {
  const token = "x".repeat(4) + "A1b2C3d4E5f6G7h8I9j0K1";
  for (const raw of [
    "Could not read D:\\cache\\feed.txt now.",
    "Could not read /var/cache/feed.txt.",
    "Could not read ~/cache/feed.txt.",
    "Request to https://example.test/api?key=abc failed.",
    `Token ${token} was rejected.`,
    `Bearer ${token} was refused.`,
    "spawn gh ENOENT",
    "connect ECONNREFUSED 127.0.0.1:443",
  ]) {
    const p = plainProblem(raw, FALLBACK);
    assert.equal(p.lead, FALLBACK, raw);
    assert.equal(p.detail, raw);
  }
});

check("an abbreviation does not end the lead sentence", () => {
  const raw = "Some searches failed, e.g. the review requests, so this list is incomplete. More text follows.";
  assert.equal(plainProblem(raw, FALLBACK).lead, "Some searches failed, e.g. the review requests, so this list is incomplete.");
});

const HOUR = 3_600_000;
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

check("a source whose fetcher wrote a failed status says when, and folds the reason", () => {
  const src: SourceResult = { rows: [], cached: true, fetchedAt: iso(3 * HOUR), fetchStatus: { state: "failed", at: iso(HOUR), reason: "HTTP 503 Service Unavailable" } };
  const f = sourceFailure("Review requests", src);
  assert.equal(f.unread, false);
  assert.match(f.lead, /^The last fetch failed 1h ago\. Showing data from 3h ago\.$/);
  assert.equal(f.detail, "HTTP 503 Service Unavailable");
  assert.doesNotMatch(f.lead, /Review requests/, "the label is not repeated");
});

check("an age is said as Time says it: no single letter for minutes, days or months", () => {
  const now = Date.parse("2026-12-22T12:00:00Z"), MIN = 60_000, DAY = 24 * HOUR;
  for (const [passed, words] of [
    [-MIN, "just now"], [59_999, "just now"], [MIN, "1 min ago"], [4 * MIN, "4 min ago"], [HOUR - 1, "59 min ago"], [HOUR, "1h ago"], [DAY - 1, "23h ago"], [DAY, "1 day ago"],
    [13 * DAY, "13 days ago"], [14 * DAY, "2 weeks ago"], [30 * DAY, "1 month ago"], [364 * DAY, "12 months ago"], [365 * DAY, "1 year ago"], [800 * DAY, "2 years ago"],
  ] as const) assert.equal(ago(now - passed, now), words);
  for (const nothing of [null, undefined, "", "soon"]) assert.equal(ago(nothing, now), "");
});

check("a source whose job is not installed names the job, not an error", () => {
  const src: SourceResult = { rows: [], cached: true, fetchedAt: iso(2 * HOUR), producer: { job: "alerts-fetch", enabled: false, managedBy: null, lastSuccessAt: null, lastRunAt: null, missing: true } };
  const f = sourceFailure("Release alerts", src);
  assert.equal(f.unread, false);
  assert.equal(f.lead, "Its job alerts-fetch is not installed, so nothing refreshes it. Showing data from 2h ago.");
  assert.equal(f.detail, undefined);
});

check("a reader error keeps the provider's plain error and its detail; a raw one is split", () => {
  assert.deepEqual(sourceFailure("GitHub", { rows: [], cached: false, error: "GitHub could not be read. The GitHub CLI is not signed in.", detail: "gh exit 4" }),
    { lead: "GitHub could not be read. The GitHub CLI is not signed in.", detail: "gh exit 4", unread: true });
  assert.deepEqual(sourceFailure("GitHub", { rows: [], cached: false, error: "gh exit 4: not logged in" }),
    { lead: "GitHub returned an error.", detail: "gh exit 4: not logged in", unread: true });
});

console.log(`\nplain problem selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
