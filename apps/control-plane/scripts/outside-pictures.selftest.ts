// Pictures from other websites in rendered Markdown wait for a click (lib/outside-pictures.ts): the HTML
// holds a placeholder and nothing a browser would fetch, on every render path. What a click does is in
// e2e/specs/25-outside-pictures.spec.mjs.
// Run: node --import tsx scripts/outside-pictures.selftest.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { marked } from "marked";
import { SafeMarkdown } from "../components/ui/SafeMarkdown";
import "../lib/marked-safe";

// What lib/markdown.ts does; that file is server-only, and React's renderer is not.
const renderMarkdown = (md: string) => marked.parse(md, { async: false }) as string;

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

(globalThis as { React?: typeof React }).React = React; // tsx compiles JSX to React.createElement
const count = (html: string, re: RegExp) => [...html.matchAll(re)].length;
const boxes = (html: string) => count(html, /data-place="box"/g);
const buttons = (html: string) => count(html, /<button /g);
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
/** Tags that make a browser fetch something. */
const FETCHES = /<(?:img|picture|source|svg|image|link|style|video|audio|iframe|object|embed|input|base|meta)\b|\s(?:srcset|poster|background|style)=/i;
const waits = (md: string, address?: string) => {
  const html = renderMarkdown(md);
  assert.doesNotMatch(html, FETCHES, md);
  if (address) assert.equal(/data-address="([^"]*)"/.exec(html)?.[1], address, md);
  return html;
};

check("a picture alone on its line is a box: its description, the site and the button", () => {
  const html = waits("Text.\n\n![A chart](https://example.com/a.png?x=1&y=2 \"Sales\")\n", "https://example.com/a.png?x=1&amp;y=2");
  assert.equal(boxes(html), 1);
  assert.match(html, /<button type="button" [^>]*aria-label="Load picture from example\.com"[^>]*>Load picture<\/button>/);
  assert.equal(words(html), "Text. A chart From example.com Load picture");
  assert.match(html, /data-title="Sales"/);
  assert.equal(boxes(waits("![a](https://example.com/1.png)\n![b](http://example.org/2.png)")), 2, "one per line");
  assert.equal(boxes(waits("- ![a](https://example.com/1.png)")), 1, "in a list");
});

check("without a description it says Picture", () => {
  assert.equal(words(waits("![](http://example.com/a.png)", "http://example.com/a.png")), "Picture From example.com Load picture");
});

check("a picture inside a line is a small button with its description", () => {
  for (const md of ["The ![build **state**](https://example.com/a.png) today", "# ![build state](https://example.com/a.png) Title", "| a |\n| --- |\n| ![build state](https://example.com/a.png) |", "**![build state](https://example.com/a.png)**"]) {
    const html = waits(md, "https://example.com/a.png");
    assert.equal(boxes(html), 0, md);
    assert.match(html, /aria-label="Load picture from example\.com: build state"/, md);
    assert.match(words(html), /Picture from example\.com: build state/, md);
  }
});

check("in a link the button goes beside it, and the link keeps its text or gets the description", () => {
  const cases: [string, string][] = [
    ["[![Build](https://example.com/b.svg)](https://example.org/ci)", "Build"],
    ["[![](https://example.com/b.svg)](https://example.org/ci)", "Picture"],
    ["[**![Build](https://example.com/b.svg)** Read more](https://example.org/ci)", "Read more"],
    ["[a [b](https://example.org/x) ![Build](https://example.com/b.svg)](https://example.org/ci)", "a b"],
    ['<a href="https://example.org/ci">![Build](https://example.com/b.svg)</a> after', "Build"],
    ['<a href="https://example.org/ci">\n\n![Build](https://example.com/b.svg)\n\n</a>\n\nafter', "Build"],
  ];
  for (const [md, text] of cases) {
    const html = waits(md, "https://example.com/b.svg");
    // The last </a>: a link in a link ends the outer one there at the latest.
    const link = /<a href="https:\/\/example\.org\/ci"[^>]*>([\s\S]*)<\/a>/.exec(html);
    assert.equal(words(link?.[1] ?? ""), text, html);
    assert.equal(buttons(link?.[1] ?? ""), 0, html);
    assert.equal(buttons(html), 1, html);
    assert.equal(boxes(html), 0, html);
  }
  assert.match(waits(cases[2][0]), /Picture from example\.com:<\/span> Build/, "a link with its own text leaves the description to the button");
});

check("every way to write another host's address waits", () => {
  const address = "https://example.com/a.png";
  for (const src of ["HTTPS://EXAMPLE.com/a.png", "//example.com/a.png", "https:example.com/a.png", "https:/example.com/a.png", "https&colon;//example.com/a.png", "https&#58;&#47;/example.com/a.png", "&sol;&sol;example.com/a.png"]) {
    waits(`![x](${src})`, address);
  }
  for (const src of ["<\\\\\\\\example.com\\a.png>", "</\\\\example.com/a.png>", "</\t/example.com/a.png>", "http:example.com/a.png"]) {
    assert.match(waits(`![x](${src})`), /data-address="https?:\/\/example\.com\/a\.png"/, src);
  }
  waits(`![x][ref]\n\n[ref]: ${address}`, address);
  assert.match(waits("![x](https://example.org@example.com/a.png)"), /From example\.com/, "the site is the host that is asked");
});

check("raw HTML and CSS load nothing", () => {
  for (const md of [
    '<img src="https://example.com/a.png" srcset="https://example.com/b.png 2x">', '<picture><source srcset="https://example.com/a.webp"></picture>',
    '<svg><image href="https://example.com/a.png"/></svg>', '<div style="background:url(https://example.com/a.png)">x</div>',
    "<style>@import url(https://example.com/a.css);</style>", '<link rel="preload" as="image" href="https://example.com/a.png">',
    'Inline <img src="https://example.com/a.png"> text', '<b style="background:url(https://example.com/a.png)">x</b>', '<video poster="https://example.com/a.png"></video>',
  ]) {
    const html = renderMarkdown(md);
    assert.doesNotMatch(html.replace(/&lt;[\s\S]*?&gt;/g, ""), FETCHES, md);
  }
});

check("a description cannot add markup", () => {
  const html = waits('![a" onclick="x() <b>&lt;i&gt;](https://example.com/a.png "t\'><b>")');
  assert.doesNotMatch(html, /<b>|<i>|" onclick/);
  assert.equal(buttons(html), 1);
});

check("the workspace's own and built-in pictures are the same HTML as before", () => {
  assert.equal(renderMarkdown("![Plan](img/plan.png)"), '<p><img src="img/plan.png" alt="Plan"></p>\n');
  assert.equal(renderMarkdown('![Plan](/a/b.png "T") ![x](../c.png)'), '<p><img src="/a/b.png" alt="Plan" title="T"> <img src="../c.png" alt="x"></p>\n');
  assert.equal(renderMarkdown("![Dot](data:image/png;base64,iVBOR)"), '<p><img src="data:image/png;base64,iVBOR" alt="Dot"></p>\n');
  assert.equal(renderMarkdown("[![Plan](plan.png)](https://example.com)"), '<p><a href="https://example.com"><img src="plan.png" alt="Plan"></a></p>\n');
});

check("a placeholder has no inline handler", () => assert.doesNotMatch(waits("![x](https://example.com/a.png)"), /\son\w+=|javascript:/i));

check("text shown as elements (transcripts, notes, comments) has no pictures at all", () => {
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(SafeMarkdown, { text: "![x](https://example.com/a.png)\n\nand ![y](https://example.com/b.png)" })), FETCHES);
});

check("rendered Markdown reaches a page only through RenderedMarkdown and RenderedDocument, which have the click", () => {
  const app = path.resolve(import.meta.dirname, "..");
  const uses: string[] = [], documents: string[] = [];
  for (const dir of ["app", "components", "lib"]) {
    for (const e of fs.readdirSync(path.join(app, dir), { recursive: true, withFileTypes: true })) {
      const file = path.join(e.parentPath, e.name);
      if (!e.isFile() || !/\.tsx?$/.test(e.name)) continue;
      const code = fs.readFileSync(file, "utf8"), name = path.relative(app, file).replaceAll("\\", "/");
      if (/dangerouslySetInnerHTML=/.test(code)) uses.push(name);
      if (/<Document\b/.test(code)) documents.push(name);
    }
  }
  assert.deepEqual(uses.sort(), ["components/ui/Icon.tsx", "components/ui/RenderedMarkdown.tsx"]);
  assert.deepEqual(documents, ["components/ui/RenderedDocument.tsx"]);
});

console.log(`\n${passed} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
