// Self-test: the Library's phone and narrow-window behaviour (frames 0136, 0141),
// pinned in app/styles/library.css and library-register.css and in the markup that
// LibraryShell and LibraryTabs add. The CSS is read as rules (selector, media, declarations), not
// as text, so a change in spacing or order does not break it:
//   - the views are one row of chips with counts (no rail): wrapping on a desktop, one
//     scrolling line at 760px and under with 44px targets and a focus ring that the
//     scrolling row cannot clip;
//   - Back from the reader is shown at 1240px and under (the reader is a split from
//     1241px), with a 44px target, and is a link; coming back puts focus and scroll
//     where they were;
//   - the kind filter is a Type select; the list is a register table or the day feed;
//   - the heading is the shared page frame; the sections are the Knowledge tabs (lib/nav.ts).
// Run: node --import tsx scripts/library-frame.selftest.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const shell = read("../components/library/LibraryShell.tsx");
const tabs = read("../components/library/LibraryTabs.tsx");
const hook = read("../lib/use-list-return.ts");

interface Rule {
  media: string | null;
  selectors: string[];
  decls: Record<string, string>;
}
/** Style rules with their media condition (one level of @media), declarations as a name-to-value map. */
function parseCss(src: string): Rule[] {
  const css = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const walk = (text: string, media: string | null) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf("{", i);
      if (open < 0) break;
      const head = text.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth) depth += text[j] === "{" ? 1 : text[j] === "}" ? -1 : 0, j++;
      const body = text.slice(open + 1, j - 1);
      if (head.startsWith("@media")) walk(body, head.replace(/^@media\s*/, "").replace(/\s+/g, " "));
      else if (!head.startsWith("@"))
        out.push({
          media,
          selectors: head.split(",").map((s) => s.trim().replace(/\s+/g, " ")),
          decls: Object.fromEntries(body.split(";").map((d) => d.split(/:(.*)/s)).filter((d) => d.length > 1).map((d) => [d[0].trim(), d[1].trim().replace(/\s+/g, " ")])),
        });
      i = j;
    }
  };
  walk(css, null);
  return out;
}
const rules = [...parseCss(read("../app/styles/library.css")), ...parseCss(read("../app/styles/library-register.css"))];
/** The merged declarations of every rule for `selector` in `media` (null: outside any media query). */
const decls = (selector: string, media: string | null = null) =>
  Object.assign({}, ...rules.filter((r) => r.media === media && r.selectors.includes(selector)).map((r) => r.decls)) as Record<string, string>;

let passed = 0;
const failed: string[] = [];
const check = (name: string, fn: () => void) => {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL  ${name}\n${String((err as Error)?.message ?? err).split("\n").slice(0, 8).join("\n")}`);
  }
};
const PHONE = "(max-width: 760px)";
const NARROW = "(max-width: 1240px)";

check("the CSS reader finds rules", () => {
  assert.equal(decls(".lib-back")["min-height"], "44px");
  assert.equal(decls(".lib-views").display, "flex");
});

check("views row: chips with counts, one scrolling line at 760px and under, 44px links", () => {
  assert.equal(decls(".lib-views", PHONE)["flex-wrap"], "nowrap");
  assert.equal(decls(".lib-views a.filter-chip", PHONE)["min-height"], "44px");
  assert.match(shell, /<nav className="lib-views" aria-label="Library views">/);
});

check("focus rings are not clipped by a scrolling row", () => {
  assert.match(decls(".lib-views a.filter-chip:focus-visible")["outline-offset"], /^-/, "the ring sits inside the link");
});

check("Back from the reader: a link, shown at 1240px and under, 44px", () => {
  assert.equal(decls(".lib-reader-bar", NARROW).display, "block");
  assert.equal(decls(".lib-back")["min-height"], "44px");
  assert.match(shell, /<Link className="lib-back" href=\{withParams\(\{ item: null \}\)\}[^>]*onClick=\{markReturn\}/);
});

check("the kind filter is a Type select; the list is the register or the feed", () => {
  assert.match(shell, /aria-label="Type"/);
  assert.match(shell, /<LibraryRegister /);
  assert.match(shell, /<GroupedRows/);
  assert.doesNotMatch(shell, /lib-facets|className="lib-rail"/, "no kind chips and no rail");
});

check("the current view is brought into view on a phone", () => {
  assert.match(shell, /\.lib-views \[aria-current="true"\]'\)\?\.scrollIntoView\(\{ inline: "center"/);
});

check("returning to the list restores scroll and puts focus on the row that was open", () => {
  assert.match(hook, /SCROLLERS = \[".lib-scroll", ".libpage-body", ".app"\]/);
  assert.match(hook, /\.lib-row-hit/);
  assert.match(shell, /useListReturn\(selectedId\)/);
  assert.match(shell, /markReturn\(\);\s*router\.push\(withParams\(\{ item: null \}\)/, "Escape returns the same way");
  assert.match(shell, /remember\(\);\s*router\.push\(withParams\(\{ item: id \}\)/, "opening an item remembers the list's place");
});

check("the heading is the shared page frame; the sections are the destination's tabs", () => {
  assert.match(tabs, /<PageHeading title="Library"/);
  assert.doesNotMatch(tabs, /<PageTabs/, "no second row of Library tabs under the Knowledge tabs");
  assert.equal(rules.some((r) => r.selectors.some((s) => /a-tabs a\[data-group\]/.test(s))), false);
});

console.log(`\nlibrary frame selftest: ${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`failed: ${failed.join("; ")}`);
  process.exit(1);
}
