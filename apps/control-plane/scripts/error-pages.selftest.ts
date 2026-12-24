// Self-test: the two error pages (app/error.tsx, app/global-error.tsx) and what their fold says (lib/error-details.ts).
//   - the details never hold a stack, a file, a folder, an address or a secret, however the message writes it, and the page's address comes
//     without its query;
//   - both pages say what happened and what to do, with Retry and a way to Overview, in the kit's alert; global-error brings its own <html>
//     and the few rules that it needs without the app's stylesheet;
//   - Retry recovers: the route boundary refreshes the route's server render before it resets (reset() alone draws the failed answer again),
//     and the page for the whole app is read again.
// In a browser: e2e/specs/45-error-pages.spec.mjs. Run: node --import tsx scripts/error-pages.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Module from "node:module";

// global-error.tsx imports the stylesheet (Next bundles it); outside Next it is a no-op.
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { detailsText, errorDetails, messageOf } = await import("../lib/error-details");
  const { default: RouteError } = await import("../app/error");
  const { default: GlobalError } = await import("../app/global-error");
  const { ErrorScreen, retryRoute } = await import("../components/shell/ErrorFrame");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");

  let failed = 0;
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      console.log(`  ok  ${name}`);
    } catch (err) {
      failed += 1;
      console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 12).join("\n")}`);
    }
  };

  check("a message keeps its words and loses every path and address", () => {
    const rows: [string, string][] = [
      ["Cannot read properties of undefined (reading 'title')", "Cannot read properties of undefined (reading 'title')"],
      ["tasks.map is not a function", "tasks.map is not a function"],
      ["1 / 2 of the rows", "1 / 2 of the rows"],
      ["ENOENT: no such file or directory, open 'C:\\made up\\a name\\x.md'", "ENOENT: no such file or directory, open (path)"],
      ["EACCES: permission denied, scandir '/srv/made up/notes'", "EACCES: permission denied, scandir (path)"],
      ["Could not open C:/made up/a name/x.md", "Could not open (path)"],
      ["Could not open \\\\server\\share one\\x.md", "Could not open (path)"],
      ["Could not open ~/made up/x", "Could not open (path)"],
      ["Could not open ../made up/x", "Could not open (path)"],
      ["at=/srv/made up/x", "at=(path)"],
      ["Failed to fetch https://dodd.invalid/tasks?q=word one", "Failed to fetch (path)"],
      ["Loading chunk 12 failed. (error: http://dodd.invalid/_next/x.js)", "Loading chunk 12 failed. (error: (path)"],
      ["Module file:///srv/x.js is broken", "Module (path)"],
      ["\"content/tasks/a name.md\" is not a task", "(path) is not a task"],
      ["content/tasks/x.md is not a task", "(path) is not a task"],
      ["bad row in content\\tasks\\x.md", "bad row in (path)"],
      ["first line\nsecond /srv/made up\nthird line", "first line second (path) third line"],
    ];
    for (const [raw, said] of rows) assert.equal(messageOf(new Error(raw)), said, raw);
  });

  check("no stack, no secret, and an end", () => {
    assert.equal(messageOf(new Error("Boom\n    at Board (webpack-internal:///(app)/x.tsx:1:2)\n    at y")), "Boom");
    assert.doesNotMatch(messageOf(new Error("refused: api_key=made-up-value-1234")), /made-up-value/);
    assert.equal(messageOf(new Error("word ".repeat(100_000))).length, 400);
    const began = performance.now();
    messageOf(new Error("x".repeat(1_000_000)));
    assert.ok(performance.now() - began < 1000, "a long word is no work");
    for (const nothing of [null, undefined, "text", {}, { message: 3 }, new Error("")]) assert.equal(messageOf(nothing), "");
  });

  check("the fold: message, reference, page, version, time", () => {
    const at = new Date("2026-12-03T10:20:30.456Z");
    const error = Object.assign(new Error("Boom"), { digest: "2338104" });
    const rows = errorDetails({ error, page: "/tasks?q=word#here", at, version: "0.66.0" });
    assert.deepEqual(rows, [["Message", "Boom"], ["Reference", "2338104"], ["Page", "/tasks"], ["Version", "0.66.0"], ["Time", "2026-12-03 10:20:30 UTC"]]);
    assert.equal(detailsText("It broke.", rows), "It broke.\nMessage: Boom\nReference: 2338104\nPage: /tasks\nVersion: 0.66.0\nTime: 2026-12-03 10:20:30 UTC");
    const kept = Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details."), { digest: "7" });
    assert.deepEqual(errorDetails({ error: kept, page: "/", at, version: null }).slice(0, 4), [["Message", "Only in the log of the dashboard, under this reference"], ["Reference", "7"], ["Page", "/"], ["Version", "Not known"]]);
    assert.deepEqual(errorDetails({ error: Object.assign(new Error(""), { digest: "/srv/x y" }), page: "", at, version: "" }).map(([name, value]) => `${name}: ${value}`).slice(0, 3), ["Message: The error said nothing", "Page: /", "Version: Not known"]);
  });

  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const drawn = (page: string) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: page }, h(RouteError, { error: new Error("ENOENT C:\\made-up"), reset: () => {} }))));

  check("error.tsx: what happened, what to do, Retry and a way out", () => {
    const m = drawn("/tasks");
    assert.match(m, /<h1>This page could not be shown<\/h1>/);
    assert.match(m, /data-tone="error"/);
    assert.match(m, /role="alert"/);
    assert.match(m, /tabindex="-1"/);
    assert.match(m, /Dodd could not show this page\. Nothing that was saved has changed\. Retry first\. If that does not help, copy the details below and send them with Feedback\./);
    assert.match(m, />Retry</);
    assert.match(m, /<a[^>]*href="\/"[^>]*>[\s\S]*?Go to Overview/);
    assert.doesNotMatch(m, /made-up|ENOENT/, "nothing of the message outside the fold");
    assert.doesNotMatch(drawn("/"), /Go to Overview/, "a link to the page that failed does nothing");
  });

  check("global-error.tsx: its own html, a title, and rules of its own", () => {
    const m = renderToStaticMarkup(h(GlobalError, { error: new Error("boom: /srv/x") }));
    assert.match(m, /^<html lang="en" style="color-scheme:dark"><head>/);
    const head = m.split("</head>")[0];
    for (const part of ["<title>Something went wrong · Dodd</title>", '<meta name="viewport"', "<style>"]) assert.ok(head.includes(part), part);
    assert.match(m, /<h1>Dōdd<\/h1>/);
    assert.match(m, /role="alert"/);
    assert.match(m, /restart Dodd on its computer/);
    assert.match(m, />Retry</);
    assert.match(m, /<a[^>]*href="\/"[^>]*>[\s\S]*?Go to Overview/);
    assert.doesNotMatch(m, /boom|\/srv/);
  });

  check("Retry of a page refreshes the server render, then resets, in that order and in the transition it is given", () => {
    const calls: string[] = [];
    retryRoute({ refresh: () => calls.push("refresh") }, () => calls.push("reset"));
    assert.deepEqual(calls.splice(0), ["refresh", "reset"]);
    retryRoute({ refresh: () => calls.push("refresh") }, () => calls.push("reset"), (go) => { calls.push("start"); go(); });
    assert.deepEqual(calls, ["start", "refresh", "reset"]);
  });

  check("Retry of the whole app reads the page again", () => {
    const calls: string[] = [];
    let onRetry: (() => void) | undefined;
    const find = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(find);
      const el = node as { type?: unknown; props?: { children?: unknown; onRetry?: () => void } } | null;
      if (el?.type === ErrorScreen) onRetry = el.props?.onRetry;
      if (el?.props) find(el.props.children);
    };
    const Seen = () => { find(GlobalError({ error: new Error("x") })); return null; };
    renderToStaticMarkup(h(Seen));
    assert.ok(onRetry, "Retry has a handler");
    (globalThis as { window?: unknown }).window = { location: { reload: () => calls.push("reload") } };
    try {
      onRetry();
      assert.deepEqual(calls, ["reload"]);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  console.log(`\nerror pages: ${failed ? "FAILED" : "ok"}`);
  if (failed) process.exit(1);
})();
