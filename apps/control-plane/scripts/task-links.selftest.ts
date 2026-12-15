// The task read mode's link classifier (lib/task-links.ts): URL vs path vs
// wiki-link, and the short labels.
//
//   pnpm --filter @dodd/control-plane selftest

import { classifyLink, shortPath, urlLabel } from "../lib/task-links";

let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = "") {
  total += 1;
  if (cond) pass += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${!cond && detail ? `  (${detail})` : ""}`);
}
const j = (v: unknown) => JSON.stringify(v);

const pr = classifyLink("https://github.com/acme/widgets/pull/12");
check("a GitHub PR is a URL labelled repo#n", pr.kind === "url" && pr.label === "widgets#12" && pr.href === "https://github.com/acme/widgets/pull/12", j(pr));
check("a GitHub PR with /files keeps the repo#n label", urlLabel("https://github.com/o/r/pull/7/files") === "r#7");
check("a GitHub issue is repo#n", urlLabel("https://github.com/acme/gadgets-v2/issues/12") === "gadgets-v2#12");
check("a GitHub repo is owner/name", urlLabel("https://github.com/acme/widgets") === "acme/widgets");
check("a Jira browse URL is its key", urlLabel("https://jira.example.com/browse/WID-1234") === "WID-1234");
check("a Jira board selectedIssue is its key", urlLabel("https://jira.example.com/jira/software/projects/A/boards/1?selectedIssue=ABC-9") === "ABC-9");
check("another URL is host and the last path segments", urlLabel("https://www.example.com/a/b/c/d") === "example.com/…/c/d", urlLabel("https://www.example.com/a/b/c/d"));
check("a bare host URL is the host", urlLabel("https://logs.example.org/") === "logs.example.org");
check("http URLs count too", classifyLink("http://localhost:38473/tasks").kind === "url");

const win = classifyLink("C:\\Users\\me\\Projects\\.wt\\widgets\\new-button");
check("a Windows path is a path, last two segments", win.kind === "path" && win.label === "…\\widgets\\new-button", j(win));
const fwd = classifyLink("C:/Users/me/Projects/widgets/docs/");
check("a forward-slash Windows path drops the trailing slash", fwd.kind === "path" && fwd.label === "…/widgets/docs" && fwd.path === "C:/Users/me/Projects/widgets/docs/", j(fwd));
const posix = classifyLink("/home/me/src/app/README.md");
check("a POSIX path is a path", posix.kind === "path" && posix.label === "…/app/README.md", j(posix));
const unc = classifyLink("\\\\server\\share\\team\\notes");
check("a UNC path is a path", unc.kind === "path" && unc.label === "…\\team\\notes", j(unc));
check("a short path is shown whole", shortPath("C:/repo") === "C:/repo" && shortPath("/a/b") === "/a/b");
check("a protocol-relative URL is not a path", classifyLink("//cdn.example/x").kind === "text");
check("a relative path is plain text", classifyLink("docs/tasks.md").kind === "text");

const wiki = classifyLink("[[2026-11-06-parallel-agent-orchestration]]");
check("a wiki-link stays a wiki-link", wiki.kind === "wiki" && wiki.target === "2026-11-06-parallel-agent-orchestration" && wiki.label === wiki.target, j(wiki));
const aliased = classifyLink("[[my-mission|The mission]]");
check("a wiki-link label after |", aliased.kind === "wiki" && aliased.target === "my-mission" && aliased.label === "The mission", j(aliased));
check("owner/name is text, not a path", classifyLink("acme/widgets").kind === "text");

console.log(`\n${pass}/${total} task-link checks passed`);
process.exit(pass === total ? 0 : 1);
