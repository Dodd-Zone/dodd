"use client";

// System > Packs (frame 0180): the installed packs as a register (v0.53 R4,
// components/register), the selected pack's About as the inspector, kept in
// the address as ?pack=. On a desktop the first pack is selected when the
// address names none. The server renders every pack's About (there are few).

import type { ReactNode } from "react";
import { RegisterSplit, RegisterTable, RegisterRowLink } from "@/components/register/RegisterSplit";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { SeverityChip, type Severity } from "@/components/ui/Chips";

export interface PackRegisterRow {
  id: string;
  label: string;
  version: string | null;
  state: { severity: Severity; label: string };
  pages: number;
  jobsOn: number;
  jobs: number;
  release: string | null;
}

export interface PackAboutPane {
  title: string;
  key: string;
  state: { severity: Severity; label: string };
  meta: string;
  body: ReactNode;
}

export function PacksRegister({ rows, abouts }: { rows: PackRegisterRow[]; abouts: Record<string, PackAboutPane> }) {
  return (
    <RegisterSplit
      label="Installed packs"
      param="pack"
      shallow
      keepUnlisted
      backLabel="Packs"
      ids={rows.map((r) => r.id)}
      list={() => (
        <RegisterTable
          caption="Installed packs"
          rows={rows}
          rowId={(r) => r.id}
          columns={[
            {
              id: "pack",
              header: "Pack",
              primary: true,
              cell: (r) => (
                <RegisterRowLink id={r.id} className="pk-row-name">
                  <b>{r.label}</b>
                  <code>{r.id}</code>
                </RegisterRowLink>
              ),
            },
            { id: "version", header: "Version", mono: true, width: "96px", cell: (r) => r.version ?? "none" },
            { id: "state", header: "State", width: "150px", cell: (r) => <SeverityChip severity={r.state.severity} label={r.state.label} /> },
            { id: "pages", header: "Pages", mono: true, end: true, width: "72px", hideOnPhone: true, cell: (r) => r.pages },
            { id: "jobs", header: "Jobs on", mono: true, end: true, width: "88px", hideOnPhone: true, cell: (r) => `${r.jobsOn} of ${r.jobs}` },
            { id: "release", header: "Release", mono: true, end: true, width: "96px", hideInSplit: true, hideOnPhone: true, cell: (r) => r.release ?? "none" },
          ]}
        />
      )}
      inspector={(id) => {
        const a = abouts[id];
        if (!a) return <RegisterInspector title="Not found">No pack {id} on this machine.</RegisterInspector>;
        return (
          <RegisterInspector recordKey={a.key} tag={<SeverityChip severity={a.state.severity} label={a.state.label} />} title={a.title} meta={a.meta}>
            <div className="pk-pane">{a.body}</div>
          </RegisterInspector>
        );
      }}
    />
  );
}
