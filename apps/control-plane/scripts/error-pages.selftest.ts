// Self-test: the two error pages (app/error.tsx, app/global-error.tsx) and what their fold says (lib/error-details.ts).
//   - the message is kept up to the first thing in it that could be data, a file, an address or a secret, and the page's address comes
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
  const { detailsText, errorDetails, LEFT_OUT, messageOf } = await import("../lib/error-details");
  const { default: RouteError } = await import("../app/error");
  const { default: GlobalError } = await import("../app/global-error");
  const { ErrorScreen, retryRoute } = await import("../components/shell/ErrorFrame");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { PathnameContext, SearchParamsContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");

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

  const checkLater = async (name: string, fn: () => Promise<void>) => {
    let wrong: unknown;
    await fn().catch((err: unknown) => { wrong = err ?? new Error("failed"); });
    check(name, () => { if (wrong) throw wrong; });
  };

  check("what a browser says of a mistake in the code stays whole", () => {
    for (const said of [
      "Cannot read properties of undefined (reading 'title')", "Cannot read properties of null (reading '0')", "Cannot set properties of undefined (setting 'openRow')",
      "tasks.map is not a function", "readTasks is not defined", "object is not iterable", "Cannot access 'rows' before initialization",
      "can't access property \"title\", task is undefined", "undefined is not an object (evaluating 'task.title')",
      "Boom", "Failed to fetch", "Loading chunk 12 failed.", "Rendered more hooks than during the previous render.", "Load failed (no answer)",
      "Expected at least one row", "Boom:\nat least one row is missing",
      "NetworkError when attempting to fetch resource.", "JSON.parse: unexpected character at line 1 column 1 of the JSON data",
      "ResizeObserver loop completed with undelivered notifications.",
    ]) assert.equal(messageOf(new Error(said)), said.replaceAll("\n", " "), said);
  });

  check("a message ends at the first thing that could be data", () => {
    const rows: [string, string][] = [
      // Files and folders, in every way that a message has of writing them.
      ["ENOENT: no such file or directory, open 'C:\\made up\\a name\\x.md'", "ENOENT: no such file or directory, open"],
      ["ENOENT: no such file or directory, open 'pay-2026.md'", "ENOENT: no such file or directory, open"],
      ["EACCES: permission denied, scandir '/srv/made up/notes'", "EACCES: permission denied, scandir"],
      ["Could not open C:/made up/a name/x.md", "Could not open"],
      ["Could not open \\\\server\\share one\\x.md", "Could not open"],
      ["Could not open ~/made up/x", "Could not open"],
      ["Could not read content/missions/2026 pay round/README.md", "Could not read"],
      ["bad row in content\\Client Example\\plan b.md", "bad row in"],
      ["blocked //files.corp.example/share/Some Body plans", "blocked"],
      ["Some Client/plan b.md is damaged", ""],
      ["Could not read Some Client/plan b.md", "Could not read"],
      ["Row 3 is wrong: some client plan.md", "Row 3 is wrong:"],
      ["\"content/tasks/a name.md\" is not a task", ""],
      ["first line\nsecond /srv/made up\nthird line", "first line second"],
      // Addresses and names of computers.
      ["Failed to fetch https://dodd.invalid/tasks?q=word one", "Failed to fetch"],
      ["Loading chunk 12 failed. (error: http://dodd.invalid/_next/x.js)", "Loading chunk 12 failed. (error:"],
      ["connect ECONNREFUSED 192.0.2.3:5432", "connect ECONNREFUSED"],
      ["getaddrinfo ENOTFOUND build-server.corp.example", "getaddrinfo ENOTFOUND"],
      ["getaddrinfo ENOTFOUND buildserver", "getaddrinfo ENOTFOUND"],
      // A value that isn't a word, and everything after the name of one that nobody else may see.
      ["refused: made-up-value-1234 and more words", "refused:"],
      ["the key is made up words", "the key"],
      ["Cannot read properties of undefined (reading 'made-up-1234')", "Cannot read properties of undefined (reading"],
      ["pay.md is not a function, made up", ""],
      ["NetworkError when attempting to fetch resource https://dodd.invalid/x", ""],
    ];
    for (const [raw, said] of rows) assert.equal(messageOf(new Error(raw)), `${said} ${LEFT_OUT}`.trim(), raw);
  });

  check("no stack, and an end", () => {
    assert.equal(messageOf(new Error("Boom\n    at Board (webpack-internal:///(app)/x.tsx:1:2)\n    at y")), "Boom");
    const long = messageOf(new Error("word ".repeat(100_000)));
    assert.ok(long.length <= 400 && long.endsWith(LEFT_OUT), String(long.length));
    const began = performance.now();
    for (const sign of ["x", "a.", "'", " ", "\n", "("]) messageOf(new Error(sign.repeat(1_000_000)));
    assert.ok(performance.now() - began < 1000, "a long message is no work");
    for (const nothing of [null, undefined, "text", {}, { message: 3 }, new Error(""), new Error(" \n ")]) assert.equal(messageOf(nothing), "");
  });

  check("the fold: message, reference, page, version, time", () => {
    const at = new Date("2026-12-03T10:20:30.456Z");
    const error = Object.assign(new Error("Boom"), { digest: "2338104" });
    const rows = errorDetails({ error, page: "/tasks?q=word#here", at, version: "0.66.0" });
    assert.deepEqual(rows, [["Message", "Boom"], ["Reference", "2338104"], ["Page", "/tasks"], ["Version", "0.66.0"], ["Time", "2026-12-03 10:20:30 UTC"]]);
    assert.equal(detailsText("It broke.", rows), "It broke.\nMessage: Boom\nReference: 2338104\nPage: /tasks\nVersion: 0.66.0\nTime: 2026-12-03 10:20:30 UTC");
    const kept = Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details."), { digest: "7" });
    assert.deepEqual(errorDetails({ error: kept, page: "/", at, version: null }).slice(0, 4), [["Message", "Only in the log of the dashboard, under this reference"], ["Reference", "7"], ["Page", "/"], ["Version", "Not known"]]);
    assert.deepEqual(errorDetails({ error, page: "/", at, version: undefined })[3], ["Version", "Not known yet"], "copied before the answer came");
    assert.deepEqual(errorDetails({ error: Object.assign(new Error(""), { digest: "made-up.md" }), page: "", at, version: "" }).map(([name, value]) => `${name}: ${value}`).slice(0, 3), ["Message: The error said nothing", "Page: /", "Version: Not known"]);
  });

  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const drawn = (page: string) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: router as never }, h(PathnameContext.Provider, { value: page.split("?")[0]! }, h(SearchParamsContext.Provider, { value: new URLSearchParams(page.split("?")[1]) }, h(RouteError, { error: new Error("ENOENT C:\\made-up"), reset: () => {} })))));

  check("error.tsx: what happened, what to do, Retry and a way out", () => {
    const m = drawn("/tasks");
    assert.match(m, /<h1>This page could not be shown<\/h1>/);
    assert.match(m, /data-tone="error"/);
    assert.match(m, /role="alert"/);
    assert.match(m, /tabindex="-1"/);
    assert.match(m, /Dodd could not show this page\. Nothing that was saved has changed\. Retry first\. If that does not help, copy the details below and add them to a Feedback report\./);
    assert.match(m, />Retry</);
    assert.match(m, /<a[^>]*href="\/"[^>]*>[\s\S]*?Go to Overview/);
    assert.doesNotMatch(m, /made-up|ENOENT/, "nothing of the message outside the fold");
    assert.doesNotMatch(drawn("/"), /Go to Overview/, "a link to the page that failed does nothing");
    assert.match(drawn("/?q=made-up"), /<a[^>]*href="\/"[^>]*>[\s\S]*?Go to Overview/, "without what the address said it may be there");
  });

  check("global-error.tsx: its own html, a title, and rules of its own", () => {
    const m = renderToStaticMarkup(h(GlobalError, { error: new Error("boom: /srv/x") }));
    assert.match(m, /^<html lang="en" style="color-scheme:dark"><head>/);
    const head = m.split("</head>")[0];
    for (const part of ["<title>Something went wrong · Dodd</title>", '<meta name="viewport"', "<style>"]) assert.ok(head.includes(part), part);
    assert.match(m, /<h1>Dōdd<\/h1>/);
    assert.match(m, /role="alert"/);
    assert.match(m, /restart Dodd on its computer\. Copy the details below before you restart Dodd\./);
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

  await checkLater("Retry of the whole app reads the page again, once the dashboard has answered", async () => {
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
    const real = globalThis.fetch;
    (globalThis as { window?: unknown }).window = { location: { reload: () => calls.push("reload") } };
    try {
      for (const [answers, reads] of [[false, 0], [true, 1]] as const) {
        globalThis.fetch = async () => { if (!answers) throw new TypeError("Failed to fetch"); return Response.json({ buildId: null, roles: { web: { dev: true } } }); };
        onRetry();
        await new Promise((next) => setTimeout(next, 20));
        assert.equal(calls.length, reads, answers ? "it answers" : "nobody answers: the browser would show a page of its own");
      }
    } finally {
      globalThis.fetch = real;
      delete (globalThis as { window?: unknown }).window;
    }
  });

  console.log(`\nerror pages: ${failed ? "FAILED" : "ok"}`);
  if (failed) process.exit(1);
})();
