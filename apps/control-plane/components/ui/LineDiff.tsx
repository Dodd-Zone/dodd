// LineDiff (Carbon base component, frames 0018 "technical rendering", 0095,
// 0096, 0100): one file's unified diff with two gutters (old and new line
// numbers), a +/− marker and the line text, in JetBrains Mono.
//
// The marker is text, not colour alone: removed lines read "−", added "+",
// context " ", and each row carries a screen-reader word ("removed", "added").
// On a phone (contract-responsive, rule D4) lines wrap instead of scrolling
// sideways; wider, the region scrolls inside itself and is focusable so a
// keyboard can scroll it (axe scrollable-region-focusable).
// The rows come from lib/line-diff.ts; pass `diff` to show one computed
// elsewhere (a server proposal's exact rows).
// Styles: app/styles/components.css. Pinned by scripts/components.selftest.ts.

import { diffLines, type LineDiff as LineDiffData } from "@/lib/line-diff";

const MARK = { context: " ", add: "+", del: "−" } as const;
const WORD = { context: "", add: "added", del: "removed" } as const;

export function LineDiff({
  path,
  before,
  after,
  diff,
  label,
}: {
  /** File path shown in the header. */
  path: string;
  before?: string;
  after?: string;
  diff?: LineDiffData;
  /** Names the scroll region; defaults to "Changes to <path>". */
  label?: string;
}) {
  const d = diff ?? diffLines(before ?? "", after ?? "");
  return (
    <section className="c-diff" aria-label={label ?? `Changes to ${path}`}>
      <header className="c-diff-head">
        <span className="c-diff-path">{path}</span>
        <span className="c-diff-counts">
          <span className="c-diff-add">+{d.added}</span> <span className="c-diff-del">−{d.removed}</span>
        </span>
      </header>
      {d.exact ? null : <p className="c-diff-note">Too large to compare line by line: every old line is shown removed and every new line added.</p>}
      <div className="c-diff-body" tabIndex={0} role="region" aria-label={`Lines of ${path}`}>
        <table className="c-diff-table">
          <tbody>
            {d.rows.map((r, i) => (
              <tr key={i} data-kind={r.kind}>
                <td className="c-diff-no">{r.oldNo ?? ""}</td>
                <td className="c-diff-no">{r.newNo ?? ""}</td>
                <td className="c-diff-mark" aria-hidden="true">
                  {MARK[r.kind]}
                </td>
                <td className="c-diff-text">
                  {WORD[r.kind] ? <span className="sr-only">{WORD[r.kind]}: </span> : null}
                  {r.text}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
