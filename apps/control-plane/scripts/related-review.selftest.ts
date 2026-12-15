// The review page for a related knowledge update shows, for every file, the text the
// approval covers. Approving a revision-set digest without the removed and added text
// on the page would be approving unseen content.
//
// The per-file diffs are LineDiff rows since the Carbon review page (3.3c): the old
// "Removed" and "Added" columns became "−" and "+" rows, so each invariant below is
// the same one as before, asked of the rows.
//
//   pnpm --filter @dodd/control-plane selftest

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

void (async () => {
  (globalThis as { React?: unknown }).React = await import("react");
  const { RelatedFileDiffs, fullyShown } = await import("../app/review/updates/RelatedFileDiffs");
  type File = Parameters<typeof fullyShown>[0][number];
  const file = (p: string, diff: File["diff"]): File & { path: string; baseDigest: string; nextDigest: string; currentDigest: string; outcome: "base" } =>
    ({ path: p, baseDigest: "a".repeat(64), nextDigest: "c".repeat(64), currentDigest: "a".repeat(64), outcome: "base", diff });
  const files = [
    file("projects/atlas/README.md", { startLine: 2, removed: "Original guidance.", added: "Revised <guide> & more.", truncated: false }),
    file("projects/atlas/method.md", { startLine: 1, removed: "", added: "\r\nRevised method.", truncated: false }),
  ];
  const html = renderToStaticMarkup(createElement(RelatedFileDiffs, { files, receipt: null }));

  check("every file's removed text is on the page, as a removed row", html.includes("Original guidance.") && /data-kind="del"/.test(html), html);
  const addedOnly = renderToStaticMarkup(createElement(RelatedFileDiffs, { files: [files[1]], receipt: null }));
  check("an added-only file shows added rows and no removed row", !/data-kind="del"/.test(addedOnly) && /data-kind="add"/.test(addedOnly), addedOnly);
  check("every file's added text is on the page, escaped", html.includes("Revised &lt;guide&gt; &amp; more.") && html.includes("Revised method."), html);
  check("each file names its path, outcome and first changed line", files.every((f) => html.includes(f.path)) && html.includes("changed block begins at line 2") && html.includes("Not attempted"), html);
  check("a carriage return is not rendered into the rows", !html.includes("\r"), html);
  check("a complete set is reviewable", fullyShown(files));

  const cut = [{ ...files[0], diff: { ...files[0].diff, truncated: true } }, files[1]];
  check("a set with a truncated file is not reviewable", !fullyShown(cut));
  check("a truncated file says why approval is unavailable", renderToStaticMarkup(createElement(RelatedFileDiffs, { files: cut, receipt: null })).includes("cannot be approved here"));

  // The page must render the diffs and gate approval on them: a list of paths and
  // digests alone is what this test exists to prevent.
  const page = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "page.tsx"), "utf8");
  const view = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "review", "updates", "ReviewView.tsx"), "utf8");
  const state = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "review-state.ts"), "utf8");
  check("the review page renders the per-file diffs", view.includes("<RelatedFileDiffs files={model.files}") && page.includes("<ReviewView"));
  check("the review page disables approval unless every diff is fully shown", /applyBlock\(model\)/.test(page) && /if \(!fullyShown\(m\.files\)\) return/.test(state));

  console.log(`${pass}/${total} related review checks passed`);
  if (pass !== total) process.exit(1);
})();
