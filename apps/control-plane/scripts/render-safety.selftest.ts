// What reaches innerHTML from the Library's markdown is safe, and every render
// path goes through lib/markdown.ts (renderMarkdown), which registers the
// sanitising extension (lib/marked-safe.ts) before it parses.
//
//   pnpm --filter @dodd/control-plane selftest
//
// Two parts: the sanitiser on hostile input, and a scan of the app's sources
// for any file other than lib/markdown, lib/links and lib/marked-safe that
// imports `marked` (it would render without the extension whenever it loaded
// first).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import "../lib/marked-safe";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const html = (md: string) => marked.parse(md, { async: false }) as string;

const script = html("before <script>alert(1)</script> after");
check("a script tag is shown as text", !/<script/i.test(script) && script.includes("&lt;script&gt;"), script);
const img = html('<img src="x" onerror="alert(1)">');
check("an element with an event handler is shown as text", !/<img/i.test(img) && !/ onerror=/i.test(img.replace(/&lt;[^]*?&gt;/g, "")), img);
const js = html("[click](javascript:alert(1))");
check("a javascript: link goes nowhere", !/javascript:/i.test(js) && js.includes('href="#"'), js);
// S-02: a scheme written with HTML entities or hidden characters must not reach href/src.
const hrefOf = (out: string) => /(?:href|src)="([^"]*)"/.exec(out)?.[1] ?? "";
const hostile: Array<[string, string]> = [
  ["named entity colon", "[x](javascript&colon;alert(1))"],
  ["decimal entity colon", "[x](javascript&#58;alert(1))"],
  ["hex entity colon", "[x](javascript&#x3a;alert(1))"],
  ["entity colon without semicolon", "[x](javascript&#58alert(1))"],
  ["entity-encoded scheme letters", "[x](&#106;avascript:alert(1))"],
  ["entity tab inside the scheme", "[x](java&Tab;script:alert(1))"],
  ["entity newline inside the scheme", "[x](java&NewLine;script:alert(1))"],
  ["literal tab inside the scheme", "[x](<java\tscript:alert(1)>)"],
  ["literal newline inside the scheme", "[x](<java\nscript:alert(1)>)"],
  ["control character in the scheme", "[x](<java\u0001script:alert(1)>)"],
  ["zero-width space in the scheme", "[x](java​script:alert(1))"],
  ["uppercase scheme", "[x](JaVaScRiPt:alert(1))"],
  ["double-encoded colon", "[x](javascript&amp;colon;alert(1))"],
  ["vbscript scheme", "[x](vbscript&colon;x)"],
  ["reference link, named entity", "[ref]: javascript&colon;alert(1)\n\n[x][ref]"],
  ["reference link, numeric entity", "[ref]: javascript&#58;alert(1)\n\n[x][ref]"],
  ["image, named entity", "![x](javascript&colon;alert(1))"],
  ["image, data:text/html via entity", "![x](data&colon;text/html;base64,PHNjcmlwdD4=)"],
];
for (const [name, md] of hostile) {
  const out = html(md);
  check(`hostile address blocked: ${name}`, (hrefOf(out) === "#" || (hrefOf(out) === "" && !/<a |<img/i.test(out))), out);
}
const ampLink = html("[x](https://example.com/?a=1&b=2)");
check("an & in a link address is escaped in the attribute", hrefOf(ampLink) === "https://example.com/?a=1&amp;b=2", ampLink);
const okRel = html("[x](docs/readme.md#top)");
check("a relative path still works", hrefOf(okRel) === "docs/readme.md#top", okRel);
const okMail = html("[x](mailto:?subject=hi)");
check("a mailto: link still works", hrefOf(okMail) === "mailto:?subject=hi", okMail);
const rawEntity = html('<a href="javascript&colon;alert(1)">x</a>');
check("a raw <a> with an entity scheme is not kept as a link", !/<a /i.test(rawEntity), rawEntity);
const dataImg =html("![x](data:text/html;base64,PHNjcmlwdD4=)");
check("a data:text/html image address is dropped", !/data:text\/html/i.test(dataImg), dataImg);
const okImg = html("![x](data:image/png;base64,iVBOR)");
check("a data:image/png image is kept", /src="data:image\/png/.test(okImg), okImg);
const details = html("<details>\n<summary>More</summary>\n\nhidden\n\n</details>");
check("plain tags without attributes are kept", details.includes("<details>") && details.includes("<summary>"), details);
const attrs = html('<details open onclick="x()">x</details>');
check("a plain tag with attributes is shown as text", !/<details /i.test(attrs), attrs);
const anchor = html('<a href="https://example.com">site</a>');
check("an <a href> to a safe address opens in a new tab", anchor.includes('href="https://example.com"') && anchor.includes('rel="noopener noreferrer"'), anchor);
for (const tag of ["code", "kbd", "pre", "script"]) {
  for (const md of [`one <${tag}><u title=a=b>x</u></${tag}> two`, `<${tag}><u title=a=b>x</u></${tag}>`, `one <${tag}> <u title=a=b>`]) {
    const out = html(md);
    check(`text after a raw <${tag}> is shown as text`, !/<u /i.test(out) && out.includes("&lt;u title=a=b&gt;"), out);
  }
}
const kept = html("<kbd>a & b</kbd> <code>x &lt; y</code>");
check("text inside a kept tag looks as before", kept.includes("<kbd>a &amp; b</kbd> <code>x &lt; y</code>"), kept);
const placeholder = html("Run it with <path> and <message>.");
check("a <placeholder> outside backticks stays visible", placeholder.includes("&lt;path&gt;") && placeholder.includes("&lt;message&gt;"), placeholder);

// Only these may import marked: everything else renders through renderMarkdown.
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED = new Set(["lib/markdown.ts", "lib/links.ts", "lib/marked-safe.ts", "scripts/render-safety.selftest.ts", "scripts/outside-pictures.selftest.ts"]);
const offenders: string[] = [];
const walk = (dir: string) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".next" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) {
      const rel = path.relative(APP, p).replace(/\\/g, "/");
      if (!ALLOWED.has(rel) && /from\s+["']marked["']|require\(["']marked["']\)/.test(fs.readFileSync(p, "utf8"))) offenders.push(rel);
    }
  }
};
for (const d of ["app", "components", "lib", "scripts"]) walk(path.join(APP, d));
check("nothing but lib/markdown, lib/links and lib/marked-safe imports marked (use renderMarkdown)", offenders.length === 0, offenders.join(", "));

console.log(`\n${pass}/${total} render-safety checks passed`);
process.exit(pass === total ? 0 : 1);
