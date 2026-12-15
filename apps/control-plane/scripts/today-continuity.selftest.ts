// Self-test: Today's session continuity (lib/data/today-continuity.ts and
// components/today/Continuity.tsx), the rules of contract-activity and erratum E1:
//   - state from the session logs only (summary or full log: completed; only a
//     handoff: interrupted; none: unknown), and no row ever says "running";
//   - scheduled runs and sessions older than a week are left out, newest first,
//     capped, and the total still counts the rest;
//   - the resume command is the session's own harness command (claude --resume,
//     codex resume, agy --resume), copy-only, and off when its folder is gone;
//   - the panel names an unreadable harness, and tells empty from unreadable;
//   - a log file counts for a session only when its frontmatter names it (two
//     sessions in one folder: a handoff and a summary), read through the folder reader;
//   - a harness home that is there but cannot be listed is told apart from one that is absent;
//   - the copy button's accessible name starts with its visible text (WCAG 2.5.3);
//   - the DOM is in reading order (Needs you, the work, sessions) with no CSS `order`, and
//     today.css shows a row's buttons without hover.
// Run: node --import tsx scripts/today-continuity.selftest.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { buildContinuity, continuityState, CONTINUITY_ROWS } = await import("../lib/data/today-continuity");
  const { SessionContinuity } = await import("../components/today/Continuity");
  const { logFilesFor } = await import("../lib/data/session-log-files");
  const { homeUnreadable } = await import("../lib/data/session-homes");
  const { CopyResume } = await import("../components/sessions/CopyResume");

  let passed = 0;
  const failed: string[] = [];
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed.push(name);
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };

  const NOW = Date.parse("2026-12-14T12:00:00Z");
  const hoursAgo = (n: number) => new Date(NOW - n * 3_600_000).toISOString();
  const row = (o: Record<string, unknown>) => ({ agent: "claude" as const, sessionId: "0f8aa3f0-b071-4cbe-b5a0-ea5fb1f5570d", label: "A session", cwd: "/work/atlas", cwdExists: true, mtime: hoursAgo(2), ...o });

  check("state: summary or the full log is completed, only a handoff is interrupted, nothing is unknown", () => {
    assert.equal(continuityState([["summary.md"]]), "completed");
    assert.equal(continuityState([["interaction-log.md"]]), "completed");
    assert.equal(continuityState([["handoff.md"]]), "interrupted");
    assert.equal(continuityState([["handoff.md"], ["summary.md"]]), "completed", "a later summary closes a handoff");
    assert.equal(continuityState([]), "unknown");
    assert.equal(continuityState(undefined), "unknown");
  });

  check("no state word is ever running or live", () => {
    const c = buildContinuity([row({ logs: [["summary.md"]] }), row({ sessionId: "b".repeat(36), logs: [["handoff.md"]] }), row({ sessionId: "c".repeat(36) })], NOW);
    assert.deepEqual(c.rows.map((r) => r.word).sort(), ["Completed", "Interrupted", "Not logged yet"]);
    assert.ok(c.rows.every((r) => !/running|live/i.test(r.word)));
  });

  check("scheduled runs and rows older than a week are left out; newest first; the total counts all in the window", () => {
    const many = Array.from({ length: 8 }, (_, i) => row({ sessionId: `${i}`.repeat(36), mtime: hoursAgo(i + 1) }));
    const c = buildContinuity([...many, row({ sessionId: "j".repeat(36), job: "nightly-digest" }), row({ sessionId: "o".repeat(36), mtime: hoursAgo(24 * 9) })], NOW);
    assert.equal(c.total, 8);
    assert.equal(c.rows.length, CONTINUITY_ROWS);
    assert.equal(c.rows[0].sessionId, "0".repeat(36));
    assert.ok(c.rows.every((r, i, a) => i === 0 || (a[i - 1].mtime ?? "") >= (r.mtime ?? "")));
  });

  check("resume is the session's own harness command, with its folder", () => {
    const c = buildContinuity(
      [row({ agent: "claude", sessionId: "c".repeat(36) }), row({ agent: "codex", sessionId: "x".repeat(36), mtime: hoursAgo(3) }), row({ agent: "antigravity", sessionId: "a".repeat(36), mtime: hoursAgo(4) })],
      NOW,
    );
    const by = Object.fromEntries(c.rows.map((r) => [r.agent, r.command]));
    assert.match(by.claude ?? "", /claude --resume c{36}$/);
    assert.match(by.codex ?? "", /codex resume x{36}$/);
    assert.match(by.antigravity ?? "", /agy --resume a{36}$/);
    assert.match(by.claude ?? "", /^cd "\/work\/atlas"; /);
  });

  check("a row links its own session page and names the last folder", () => {
    const c = buildContinuity([row({ agent: "codex", cwd: "C:\\Users\\me\\work\\relay" })], NOW);
    assert.equal(c.rows[0].place, "relay");
    assert.equal(c.rows[0].href, `/sessions/codex?id=${encodeURIComponent(c.rows[0].sessionId)}`);
    assert.equal(buildContinuity([row({})], NOW).rows[0].href.startsWith("/sessions?id="), true);
  });

  check("an untitled session says so", () => {
    assert.equal(buildContinuity([row({ label: "   " })], NOW).rows[0].title, "Untitled session");
  });

  const html = (c: ReturnType<typeof buildContinuity>, unreadable: string[] = []) => renderToStaticMarkup(h(SessionContinuity, { data: c, unreadable }));

  check("the panel: a named section, state chips, the copy button says it only copies, the command is shown", () => {
    const m = html(buildContinuity([row({ logs: [["summary.md"]], tasks: ["T-0042"] }), row({ sessionId: "b".repeat(36), mtime: hoursAgo(5), logs: [["handoff.md"]], cwdExists: false })], NOW));
    assert.match(m, /<section[^>]*aria-labelledby="td-cont-h"/);
    assert.match(m, /<h2 id="td-cont-h"[^>]*>\s*Session continuity/);
    assert.match(m, /data-state="completed"[^>]*>Completed</);
    assert.match(m, /data-state="interrupted"[^>]*>Interrupted</);
    assert.match(m, /Copy resume command/);
    assert.match(m, /<code[^>]*>cd &quot;\/work\/atlas&quot;; claude --resume /);
    assert.match(m, /T-0042/);
    assert.match(m, /disabled/, "a removed folder turns its button off");
    assert.doesNotMatch(m, /running|launch|start session/i);
  });

  check("nothing a function crosses to the client: every prop of every CopyResume is plain data", () => {
    // renderToStaticMarkup does not serialise props, but Next does between a server and a client component.
    const tree = SessionContinuity({ data: buildContinuity([row({ agent: "codex" }), row({ sessionId: "b".repeat(36) })], NOW), unreadable: [] });
    const found: Record<string, unknown>[] = [];
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      if (el.props && typeof el.type === "function" && (el.type as { name?: string }).name === "CopyResume") found.push(el.props);
      if (el.props) walk(el.props.children);
    };
    walk(tree);
    assert.equal(found.length, 2);
    const plain = (v: unknown): boolean => v === null || ["string", "number", "boolean", "undefined"].includes(typeof v) || (typeof v === "object" && Object.values(v as object).every(plain));
    for (const props of found) assert.ok(Object.values(props).every(plain), JSON.stringify(Object.keys(props)));
    assert.deepEqual(found.map((p) => p.agentId), ["codex", "claude"]);
  });

  check("the panel tells empty from unreadable, and names what it could not read beside real rows", () => {
    assert.match(html(buildContinuity([], NOW)), /No sessions in the last 7 days/);
    const bad = html(buildContinuity([], NOW), ["Codex"]);
    assert.match(bad, /Sessions could not be read/);
    assert.match(bad, /Codex/);
    assert.doesNotMatch(bad, /No sessions in the last/);
    assert.match(html(buildContinuity([row({})], NOW), ["Codex"]), /Could not read: Codex\./);
  });

  const SID_A = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";
  const SID_B = "bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb";
  const SID_C = "cccccccc-3333-4333-8333-cccccccccccc";

  check("a log file counts for a session only when its frontmatter names it (two sessions in one folder)", () => {
    const root = mkdtempSync(join(tmpdir(), "dodd-cont-"));
    try {
      const folder = join(root, "missions", "m", "sessions", "2026-12-13-two");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "handoff.md"), `---\ntype: session\nsession_id: ${SID_A}\n---\n# Handoff\n`);
      writeFileSync(join(folder, "summary.md"), `---\ntype: session\nsession_id: ${SID_B}\n---\n# Summary\n`);
      writeFileSync(join(folder, "interaction-log.md"), `---\ntype: session\nsession_id: [${SID_B}, ${SID_C}]\n---\n`);
      const rel = "missions/m/sessions/2026-12-13-two";
      assert.deepEqual(logFilesFor(root, rel, SID_A), ["handoff.md"]);
      assert.deepEqual(logFilesFor(root, rel, SID_B), ["summary.md", "interaction-log.md"]);
      assert.deepEqual(logFilesFor(root, rel, SID_C), ["interaction-log.md"]);
      assert.deepEqual(logFilesFor(root, rel, "dddddddd-4444-4444-8444-dddddddddddd"), []);
      // The point of it: A, which only handed off, is not Completed because B has a summary in the same folder.
      assert.equal(continuityState([logFilesFor(root, rel, SID_A)]), "interrupted");
      assert.equal(continuityState([logFilesFor(root, rel, SID_B)]), "completed");
      // A folder outside the content root, a missing folder and no folder hold nothing.
      assert.deepEqual(logFilesFor(root, "../..", SID_A), []);
      assert.deepEqual(logFilesFor(root, "missions/none", SID_A), []);
      assert.deepEqual(logFilesFor(root, undefined, SID_A), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  check("a harness home that is there but cannot be listed is unreadable; an absent one is not", () => {
    const root = mkdtempSync(join(tmpdir(), "dodd-home-"));
    try {
      assert.equal(homeUnreadable(join(root, "absent"), "projects"), false, "not installed: not a failure");
      const empty = join(root, "empty");
      mkdirSync(empty);
      assert.equal(homeUnreadable(empty, "projects"), false, "a home with no transcript folder yet");
      const ok = join(root, "ok");
      mkdirSync(join(ok, "projects"), { recursive: true });
      assert.equal(homeUnreadable(ok, "projects"), false);
      const file = join(root, "afile");
      writeFileSync(file, "x");
      assert.equal(homeUnreadable(file, "projects"), true, "a home that is a file");
      const odd = join(root, "odd");
      mkdirSync(odd);
      writeFileSync(join(odd, "projects"), "x");
      assert.equal(homeUnreadable(odd, "projects"), true, "a transcript folder that is a file");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  check("the copy button's accessible name starts with its visible text (WCAG 2.5.3)", () => {
    const m = renderToStaticMarkup(h(CopyResume, { session: { sessionId: SID_A, cwd: "/work/atlas", cwdExists: true }, agentId: "claude", label: "Copy resume command", className: "s-btn td-resume" }));
    assert.doesNotMatch(m, /aria-label/, "no aria-label that could disagree with the text");
    assert.match(m, /<span>Copy resume command<\/span><span class="sr-only"> for session aaaaaaaa<\/span>/);
    const gone = renderToStaticMarkup(h(CopyResume, { session: { sessionId: SID_A, cwd: "/work/gone", cwdExists: false }, agentId: "codex", label: "Copy resume command" }));
    assert.match(gone, /<span>Folder gone<\/span><span class="sr-only"> \(session aaaaaaaa cannot be resumed/);
    assert.match(gone, /disabled/);
    const icon = renderToStaticMarkup(h(CopyResume, { session: { sessionId: SID_A }, variant: "icon" }));
    assert.match(icon, /aria-label="Copy the resume command for session aaaaaaaa"/, "the icon button has no text, so it keeps its whole name");
  });

  const css = readFileSync(new URL("../app/styles/today.css", import.meta.url), "utf8");
  const view = readFileSync(new URL("../components/today/TodayView.tsx", import.meta.url), "utf8");
  check("the DOM is in reading order, Needs you then the agenda then sessions and the workspace, and no rule reorders it", () => {
    const body = view.slice(view.indexOf('<div className="td-cols">'));
    const need = body.indexOf("<NeedsYou ");
    const agenda = body.indexOf("<Agenda ");
    const cont = body.indexOf("{continuity}");
    const ws = body.indexOf("{workspace}");
    assert.ok(need > 0 && need < agenda && agenda < cont && cont < ws, "Needs you, then the agenda, then continuity, then the workspace");
    assert.ok(body.indexOf('className="td-main"') < body.indexOf('className="td-aside"'), "the main column comes first in the DOM");
    assert.doesNotMatch(css, /^\s*(?:\.td-[\w-]+(?:, )?)+ \{[^}]*\border:/m, "no .td rule uses order");
    const narrow = css.slice(css.indexOf("@media (max-width: 1240px)"));
    assert.match(narrow, /\.td-cols \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  });
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  check("today.css: a row's buttons need no hover (phone and any pointer that cannot hover), as 44px targets", () => {
    assert.match(phone, /\.td-row \.acts-row \{ display: flex/);
    assert.match(css, /@media \(hover: none\) \{\s*\.td-row \.acts-row \{ display: flex; \}/);
    assert.match(phone, /min-height: 44px/);
    assert.doesNotMatch(css, /\.td-pi:hover \.td-pi-acts/, "the side panel's buttons are not hover-only");
  });

  if (failed.length) {
    console.log(`today continuity selftest: ${passed} passed, ${failed.length} failed`);
    process.exit(1);
  }
  console.log(`today continuity selftest: ${passed} passed, 0 failed`);
})();
