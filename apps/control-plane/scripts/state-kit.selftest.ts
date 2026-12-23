// Self-test: the state kit (components/ui/StateBlocks.tsx) and the error
// boundaries, rendered to static markup. Checks what each block promises:
//   - every block is a named group, status or alert (aria-labelledby points at
//     its visible title) and its chip is an icon plus a word;
//   - loading is a busy status whose skeleton is hidden from assistive tech;
//   - error is an alert that names its source, and empty and error never share
//     a tone, so a failed read cannot look like a real zero;
//   - partial lists each part's outcome in words;
//   - error.tsx and global-error.tsx render the block with a way out, show the
//     digest and never the error's message, and global-error brings its own <html>;
//   - Try again recovers: the route boundary refreshes the route's server render
//     before it resets (reset() alone re-renders the failed response), and the
//     global boundary reloads the page.
// Run: node --import tsx scripts/state-kit.selftest.ts
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Module from "node:module";

// global-error.tsx imports the stylesheet (Next bundles it); outside Next it is a no-op.
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

void (async () => {
(globalThis as { React?: unknown }).React = await import("react");
const { LoadingBlock, EmptyBlock, ErrorBlock, PartialBlock } = await import("../components/ui/StateBlocks");
const { default: RouteError } = await import("../app/error");
const { default: GlobalError } = await import("../app/global-error");
const { retryRoute, RetryRouteButton } = await import("../components/shell/ErrorFrame");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { Button } = await import("../components/ui/Button");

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
// Every element in a React element tree, for finding a handler without a DOM.
const walk = (node: unknown, out: Array<{ type: unknown; props: Record<string, unknown> }> = []) => {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out));
  else if (node && typeof node === "object" && "props" in node) {
    const el = node as { type: unknown; props: Record<string, unknown> };
    out.push(el);
    walk(el.props.children, out);
    walk(el.props.actions, out);
  }
  return out;
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const named = (m: string, tag = "p") => {
  const id = m.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(id, "aria-labelledby set");
  assert.match(m, new RegExp(`<${tag} id="${id}" class="st-title">`));
};

check("LoadingBlock: a busy status with a hidden skeleton and a name", () => {
  const m = html(h(LoadingBlock, { title: "Reading the diff", detail: "Validating base states", rows: 3 }));
  assert.match(m, /role="status"[^>]*aria-busy="true"|aria-busy="true"[^>]*role="status"/);
  named(m);
  assert.match(m, /Reading the diff/);
  assert.match(m, /Validating base states/);
  assert.match(m, /<div class="st-skel" aria-hidden="true">(<span class="a-skel"[^>]*><\/span>){3}<\/div>/);
  assert.match(m, /class="st-chip"><svg[^>]*aria-hidden="true"[\s\S]*<\/svg>Loading</);
});

check("LoadingBlock: rows are clamped to 1..6", () => {
  assert.equal((html(h(LoadingBlock, { rows: 0 })).match(/a-skel/g) ?? []).length, 1);
  assert.equal((html(h(LoadingBlock, { rows: 50 })).match(/a-skel/g) ?? []).length, 6);
});

check("EmptyBlock: neutral, named, says what is empty, offers the action it is given", () => {
  const m = html(h(EmptyBlock, { title: "No pending reviews", actions: h("a", { href: "/review?tab=history" }, "View history") }, "All proposals are resolved."));
  assert.match(m, /data-state="empty" data-tone="neutral"/);
  assert.match(m, /role="group"/);
  named(m);
  assert.match(m, /All proposals are resolved\./);
  assert.match(m, /class="st-actions"><a href="\/review\?tab=history">View history<\/a>/);
  assert.doesNotMatch(html(h(EmptyBlock, { title: "No tasks" })), /st-actions/, "no invented action");
});

check("ErrorBlock: an alert in the danger tone that names its source", () => {
  const m = html(h(ErrorBlock, { title: "Tasks could not be read", source: "content/tasks" }, "The files are unchanged."));
  assert.match(m, /data-state="error" data-tone="danger"/);
  assert.match(m, /role="alert"/);
  named(m);
  assert.match(m, /Source: <code>content\/tasks<\/code>/);
  assert.match(m, /Could not load/);
  assert.doesNotMatch(html(h(ErrorBlock, { title: "x" })), /Source:/);
});

check("ErrorBlock: the title can be the page's h1", () => {
  named(html(h(ErrorBlock, { title: "Boom", titleAs: "h1" })), "h1");
});

check("empty and error never share a tone or a role", () => {
  const e = html(h(EmptyBlock, { title: "x" }));
  const r = html(h(ErrorBlock, { title: "x" }));
  assert.notEqual(e.match(/data-tone="(\w+)"/)![1], r.match(/data-tone="(\w+)"/)![1]);
  assert.doesNotMatch(e, /role="alert"/);
});

check("PartialBlock: a status with each part's outcome in words", () => {
  const m = html(h(PartialBlock, {
    title: "1 written, 1 failed, 1 not attempted",
    items: [
      { name: "a.md", outcome: "Written", tone: "ok" },
      { name: "b.md", outcome: "Failed (file lock)", tone: "danger" },
      { name: "c.md", outcome: "Not attempted" },
    ],
  }));
  assert.match(m, /data-state="partial" data-tone="danger"/);
  assert.match(m, /role="status"/);
  named(m);
  assert.equal((m.match(/<li /g) ?? []).length, 3);
  for (const word of ["Written", "Failed (file lock)", "Not attempted"]) assert.match(m, new RegExp(`</svg>${word.replace(/[()]/g, "\\$&")}</span>`));
  assert.doesNotMatch(html(h(PartialBlock, { title: "x" })), /st-items/);
});

check("PartialBlock: coral when a part failed (frame 0022), amber when none did", () => {
  const failed = html(h(PartialBlock, { title: "x", items: [{ name: "a", outcome: "Failed", tone: "danger" }] }));
  const held = html(h(PartialBlock, { title: "x", items: [{ name: "a", outcome: "Not attempted" }] }));
  assert.match(failed, /data-state="partial" data-tone="danger"/);
  assert.match(held, /data-state="partial" data-tone="warn"/);
});

check("error.tsx: the block with Try again and a way out, digest only", () => {
  const err = Object.assign(new Error("ENOENT C:\\secret\\path"), { digest: "d1g3st" });
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const m = html(h(AppRouterContext.Provider, { value: router as never }, h(RouteError, { error: err, reset: () => {} })));
  named(m, "h1");
  assert.match(m, /role="alert"/);
  assert.match(m, /<h1[^>]*>This page could not be shown<\/h1>/);
  assert.match(m, /<title>This page could not be shown · Dodd<\/title>/);
  assert.match(m, /<button[^>]*>[\s\S]*Try again<\/span><\/button>/);
  assert.match(m, /<a class="c-btn c-btn--secondary" href="\/">Go to Overview<\/a>/);
  assert.match(m, /<code>d1g3st<\/code>/);
  assert.doesNotMatch(m, /secret|ENOENT/, "the message never reaches the page");
  assert.match(m, /tabindex="-1"/);
});

check("global-error.tsx: brings its own html and body, same block", () => {
  const m = html(h(GlobalError, { error: new Error("boom: /home/x") }));
  assert.match(m, /^<html lang="en"><head><title>Something went wrong · Dodd<\/title><\/head><body>/);
  named(m, "h1");
  assert.match(m, /role="alert"/);
  assert.match(m, /<a href="\/" class="c-btn c-btn--secondary">Reload from Overview<\/a>/);
  assert.doesNotMatch(m, /boom|\/home\/x/);
  assert.doesNotMatch(m, /Error reference/, "no digest, no reference line");
});

check("route Try again refreshes the server render, then resets, in that order", () => {
  const calls: string[] = [];
  retryRoute({ refresh: () => calls.push("refresh") }, () => calls.push("reset"));
  assert.deepEqual(calls, ["refresh", "reset"]);
});

check("route Try again button is wired to the retry, not to reset alone", () => {
  const calls: string[] = [];
  const router = { refresh: () => calls.push("refresh"), push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  let onClick: (() => void) | undefined;
  const Capture = () => {
    const el = RetryRouteButton({ reset: () => calls.push("reset") }) as { type: unknown; props: { onClick: () => void } };
    assert.equal(el.type, Button);
    onClick = el.props.onClick;
    return null;
  };
  html(h(AppRouterContext.Provider, { value: router as never }, h(Capture)));
  assert.ok(onClick, "the button has a handler");
  onClick();
  assert.deepEqual(calls, ["refresh", "reset"]);
});

check("global-error Try again reloads the page", () => {
  const calls: string[] = [];
  (globalThis as { window?: unknown }).window = { location: { reload: () => calls.push("reload") } };
  try {
    const tree = GlobalError({ error: new Error("x") });
    const retry = walk(tree).find((el) => el.type === Button);
    assert.ok(retry && typeof retry.props.onClick === "function", "Try again button found");
    (retry.props.onClick as () => void)();
    assert.deepEqual(calls, ["reload"]);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

console.log(`\nstate kit selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
})();
