"use client";

// /review/activation on the register + inspector v2 (components/register, R4; frame 0166, phone 0167): the
// groups that wait as a register, the row in the address as ?group=<key>|<state> (a group can wait twice: a
// change and a restore), the first one shown beside the list on a desktop. A group that waits opens its review and approval; a group the address names that waits
// for nothing opens its approved record (History links) or says it was not found.
// Server data comes in as props; `after` (what is not delivered, this machine's approvals) follows the rows.

import type { ReactNode } from "react";
import type { PendingGroup } from "@dodd/activation";
import { RegisterRowLink, RegisterSplit } from "@/components/register/RegisterSplit";
import type { ApprovedGroup } from "@/lib/data/activation";
import { KIND_WORD, STATE_WORD, groupName, rowId, summaryLine } from "@/lib/activation-view";
import { ActivationInspector, HistoryInspector, MissingGroupInspector } from "./ActivationInspector";
import { countOf } from "./ActivationList";
import { RoleTag } from "../RoleTag";

export function ActivationSplit({ groups, approved, empty, after }: { groups: PendingGroup[]; approved: ApprovedGroup | null; empty: ReactNode; after: ReactNode }) {
  const byRow = new Map(groups.map((g) => [rowId(g), g]));
  return (
    <RegisterSplit
      label="Waiting for approval"
      param="group"
      ids={groups.map(rowId)}
      backLabel="Activation"
      keepUnlisted
      empty={<>{empty}{after}</>}
      list={(reg) => (
        <>
          <div className="rv-table ac-table">
            <div className="ac-thead" aria-hidden="true">
              <span>Group</span><span>Kind</span><span>State</span><span>Files</span><span>Approved</span>
            </div>
            <ul className="ac-list" aria-label="Waiting for approval">
              {groups.map((g) => {
                const s = STATE_WORD[g.state];
                return (
                  <li key={rowId(g)} className="ac-row" data-kind={g.kind} data-state={g.state} {...reg.rowProps(rowId(g))}>
                    <RegisterRowLink id={rowId(g)} className="ac-row-title">{groupName(g.group)}</RegisterRowLink>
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
          {after}
        </>
      )}
      inspector={(id) => {
        const g = byRow.get(id);
        if (g) return <ActivationInspector key={id} g={g} closeHref="/review/activation" />;
        const group = id.split("|")[0];
        if (approved && approved.group === group) return <HistoryInspector key={`history|${group}`} a={approved} />;
        return <MissingGroupInspector key={`missing|${id}`} group={group} />;
      }}
    />
  );
}
