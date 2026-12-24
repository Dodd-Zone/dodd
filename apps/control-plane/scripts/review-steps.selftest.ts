// Self-test: the notice of paused lessons (components/review/PausedNotice.tsx), drawn without a browser. With a new lesson that the
// set leaves out, it names the two approvals that are left; with none, it says nothing more than before.
// Run: node --import tsx scripts/review-steps.selftest.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReviewNotice } from "../lib/review-queue";

const notice = (waiting: { name: string; reason: string }[]): ReviewNotice => ({
  id: "lessons-paused", kind: "lesson", title: "Lessons are paused on this machine", why: "No lesson is approved here yet.", effect: "Agents get no lesson until you approve the current set.",
  state: { word: "Not approved yet", role: "warn" }, set: { remark: "The lessons as they are committed.", approve: [], waiting }, actions: [],
});

test("the paused notice names the steps that are left", async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { PausedNotice } = await import("../components/review/PausedNotice");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const draw = (waiting: { name: string; reason: string }[]) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PausedNotice, { notice: notice(waiting), focusAfter: { current: null } }))).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

  assert.match(draw([{ name: "quote-paths", reason: "isn't committed yet" }]), /Two steps are left for quote-paths: approve the current set here, then approve that lesson\. No commit is needed/);
  assert.match(draw([{ name: "a", reason: "isn't committed yet" }, { name: "b", reason: "isn't committed yet" }]), /Two steps are left for 2 new lessons: .* then approve each of them\./);
  for (const waiting of [[], [{ name: "big", reason: "isn't a valid lesson" }]]) assert.doesNotMatch(draw(waiting), /steps are left/);
});
