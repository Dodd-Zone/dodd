// Direct selftest for plugins/dodd/hooks/advisor-context.mjs:
//   node plugins/dodd/hooks/advisor-context.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { authorPattern, catalogProblems, defaultCatalog, mergeCatalog } from "../../../packages/core-lib/src/models.mjs";
import { familyOfAuthor, globToRegExp, parseTaskFrontmatter, reviewAuthor, riskContext, taskContext } from "./advisor-context.mjs";

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 400)})` : ""}`);
}

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "dodd-advisor-ctx-")));

try {
  // 1. parseTaskFrontmatter on malformed / missing frontmatter
  check("parseTaskFrontmatter: missing delimiters -> null", parseTaskFrontmatter("no frontmatter here") === null);
  check("parseTaskFrontmatter: unclosed frontmatter -> null", parseTaskFrontmatter("---\nid: T-0001\ntitle: x\n") === null);
  const odd = parseTaskFrontmatter("---\nid: T-0001\n  - orphan item\nbroken line without colon\nlabels:\n  - core\n---\nBody text");
  check("parseTaskFrontmatter: skips malformed lines without throwing", odd?.fm?.id === "T-0001" && odd.fm.labels?.[0] === "core" && odd.body === "Body text", odd);

  // 2. globToRegExp on ** and Windows separators
  const re = globToRegExp("plugins\\dodd\\hooks\\**");
  check("globToRegExp: handles ** and Windows backslashes", re.test("plugins/dodd/hooks/model-advisor.mjs") && re.test("plugins/dodd/hooks/sub/a.mjs") && !re.test("plugins/dodd/other/a.mjs"));
  const ws = path.join(tmp, "ws");
  fs.mkdirSync(path.join(ws, "profiles"), { recursive: true });
  fs.writeFileSync(path.join(ws, "profiles", "M.yaml"), "repos:\n  - name: m\n    review:\n      high-risk:\n        - \"src\\\\auth\\\\**\"\n");
  check("riskContext: profile high-risk glob with Windows separators matches", riskContext(ws, "edit src/auth/login.ts")?.tier === "T4");
  const projectDir = path.join(ws, "content", "projects", "sample");
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, "project.yaml"), "project: SAMPLE\nrepos:\n  - name: app\n    review:\n      high-risk:\n        - \"sensitive/**\"\n");
  check("riskContext reads high-risk globs from project configuration", riskContext(ws, "edit sensitive/config.ts")?.tier === "T4");

  fs.mkdirSync(path.join(ws, "content", "tasks"), { recursive: true });
  fs.writeFileSync(path.join(ws, "content", "tasks", "T-0002-one-label.md"), "---\nid: T-0002\nlabels: Urgent\n---\nx\n");
  const labels = taskContext(ws, "do T-0002")?.labels;
  check("taskContext: one label without a list is a list of one", labels?.length === 1 && labels[0] === "urgent", labels);

  // 3. reviewAuthor when a presence file is corrupt
  const presDir = path.join(ws, ".dodd", "presence");
  fs.mkdirSync(presDir, { recursive: true });
  fs.writeFileSync(path.join(presDir, "corrupt-1.json"), "{not valid json");
  fs.writeFileSync(path.join(presDir, "good-2.json"), JSON.stringify({ session: "good-2", harness: "codex", branch: "feat/codex-branch" }));
  const author = reviewAuthor(ws, "review feat/codex-branch", null);
  check("reviewAuthor: skips corrupt presence file and reads valid one", author?.family === "gpt" && author?.source === "presence", author);

  // 4. authorVendors from models.json (and custom catalog override)
  check("familyOfAuthor: resolves aliases from models.json", familyOfAuthor("Opus") === "claude" && familyOfAuthor("Argon") === "gemini" && familyOfAuthor("gpt-6.2") === "gpt" && familyOfAuthor("unknown-tool") === null);
  const customCat = { authorVendors: { custom: ["nebula-bot"] }, harnesses: {} };
  check("reviewAuthor: uses catalog.authorVendors", reviewAuthor(ws, "written by nebula-bot", null, customCat)?.family === "custom");

  // 5. a bad workspace alias is skipped, the good ones still match, and the bad one is named
  const badCat = mergeCatalog(defaultCatalog(), { authorVendors: { custom: ["(", "nebula-bot"] }, harnesses: {} });
  let pat = null;
  let threw = null;
  try {
    pat = authorPattern(badCat);
  } catch (e) {
    threw = e;
  }
  check("authorPattern: a bad alias does not throw", !threw && pat instanceof RegExp, String(threw));
  check("authorPattern: good aliases still match after a bad one", pat?.exec("written by nebula-bot")?.[1] === "nebula-bot" && pat?.exec("written by codex")?.[1] === "codex");
  check("reviewAuthor: a bad alias keeps the advice for the good ones", reviewAuthor(ws, "written by nebula-bot", null, badCat)?.family === "custom");
  check("mergeCatalog: workspace aliases add to the built-in ones", badCat.authorVendors.gpt?.includes("codex") && badCat.authorVendors.custom.length === 2);
  const problems = catalogProblems(mergeCatalog(badCat, { harnesses: { codex: { models: [{ match: "gpt[", family: "x", vendor: "gpt", tier: 1, pool: "credits" }] } } }));
  check("catalogProblems: names the bad alias and the bad model pattern", problems.length === 2 && problems.some((p) => p.includes('authorVendors.custom alias "("')) && problems.some((p) => p.includes('"gpt["')), problems);
  check("catalogProblems: the built-in catalog is clean", catalogProblems(defaultCatalog()).length === 0);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
