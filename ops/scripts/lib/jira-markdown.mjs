// Markdown that survives Jira's markdown import (editJiraIssue / createJiraIssue
// with markdown content), and fits its description limit. The import is lossy:
// a link whose label has backticks loses its URL, a table cell that starts with
// "0." or "1." is read as a list and emptied, and a description over about 32K
// characters is refused (CONTENT_LIMIT_EXCEEDED: 33.6K failed, 31.97K passed).
// See the workspace's mcp-integration-gotchas page, "Jira's markdown import".

export const DEFAULT_BUDGET = 31_000;

const FENCE = /^(\s*)(```|~~~)/;

/** Make markdown safe for Jira's import. Options: dropCode (replace fenced code
 *  blocks with a one-line note), shortSha (cut 40-character hex SHAs to 10).
 *  Returns { text, changes } where changes counts each kind of fix. */
export function sanitizeForJira(md, { dropCode = false, shortSha = true } = {}) {
  const changes = { linkLabels: 0, numberedCells: 0, codeBlocks: 0, shas: 0 };
  const out = [];
  let fence = null;
  let fenceLines = 0;
  for (const line of md.replace(/\r\n/g, '\n').split('\n')) {
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[2] === fence) {
        fence = null;
        if (dropCode) out.push(`(code omitted: ${fenceLines} line${fenceLines === 1 ? '' : 's'})`);
        else out.push(line);
      } else {
        fenceLines += 1;
        if (!dropCode) out.push(line);
      }
      continue;
    }
    if (f) {
      fence = f[2];
      fenceLines = 0;
      changes.codeBlocks += dropCode ? 1 : 0;
      if (!dropCode) out.push(line);
      continue;
    }
    let l = line.replace(/\[([^\]]*`[^\]]*)\]\(([^)\s]+)\)/g, (_m, label, url) => {
      changes.linkLabels += 1;
      return `[${label.replace(/`/g, '')}](${url})`;
    });
    if (/^\s*\|/.test(l)) {
      // "| 0. foo |" -> "| 0) foo |": a number and a dot at the start of a cell is read as a list.
      l = l.replace(/\|(\s*)(\d+)\.(\s)/g, (_m, sp, n, after) => {
        changes.numberedCells += 1;
        return `|${sp}${n})${after}`;
      });
    }
    if (shortSha) {
      l = l.replace(/\b[0-9a-f]{40}\b/g, (sha) => {
        changes.shas += 1;
        return sha.slice(0, 10);
      });
    }
    out.push(l);
  }
  return { text: out.join('\n'), changes };
}

/** Whether the text fits Jira's description limit, with the margin. */
export function checkBudget(text, budget = DEFAULT_BUDGET) {
  return { length: text.length, budget, fits: text.length <= budget, over: Math.max(0, text.length - budget) };
}
