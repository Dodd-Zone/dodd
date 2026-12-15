// The register of /review/activation (frame 0166; phone 0167's list): one row per group that waits, under
// a column header (group, kind, state, files, approved revision), with its state as a word and a glyph,
// never colour alone. The group name is the row's link, stretched over the row. Server-safe, so
// scripts/activation-page.selftest.ts renders it.

import Link from "next/link";
import type { PendingGroup } from "@dodd/activation";
import { RoleTag } from "../RoleTag";
import { KIND_WORD, STATE_WORD, groupName, rowHref, summaryLine } from "@/lib/activation-view";

/** How many things the owner reviews in a group: its files, or a check's commands. */
export const countOf = (g: PendingGroup) => (g.kind === "check" ? Math.max(g.commands?.approved.length ?? 0, g.commands?.current.length ?? 0) : (g.members ?? []).length);

export function ActivationList({ groups, selected }: { groups: PendingGroup[]; selected: string | null }) {
  return (
    <div className="rv-table ac-table">
      <div className="ac-thead" aria-hidden="true">
        <span>Group</span><span>Kind</span><span>State</span><span>Files</span><span>Approved</span>
      </div>
      <ul className="ac-list" aria-label="Waiting for approval">
        {groups.map((g) => {
          const s = STATE_WORD[g.state];
          const href = rowHref(g);
          const key = `${g.group}|${g.state}`;
          return (
            <li key={key} className="ac-row" data-kind={g.kind} data-selected={selected === key ? "" : undefined}>
              <Link href={href} className="ac-row-title" aria-current={selected === key ? "true" : undefined}>{groupName(g.group)}</Link>
              <span className="ac-kind">{KIND_WORD[g.kind]}</span>
              <RoleTag role={s.role} glyph={s.glyph} word={s.word} />
              <span className="ac-row-count">{countOf(g)}</span>
              <span className="ac-row-when">{g.approved ? `r${g.approved.revision}` : "never"}</span>
              <span className="ac-row-detail">{summaryLine(g)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
