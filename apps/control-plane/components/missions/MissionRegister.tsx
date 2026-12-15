"use client";

// The mission register (frames 0158 M5b and 0105 M8): one row per mission with its status tag,
// open tasks, checkpoints and the next step; what needs you sits under the title. Inside the R4
// RegisterSplit (MissionsView) a row selects its record into the inspector beside the list
// (?mission=<slug>); the first row is selected at 1241px and up. A table beside the rail, a list of
// rows on a phone (760px and under, the split's "page" form); only one is rendered at a time.
// An investigation's row opens a short inspector whose action is its workbench.
// Styles: app/styles/missions.css. Pinned by scripts/mission-register.selftest.ts.

import { Flag } from "@/components/missions/MissionFlag";
import { RegisterRowLink, useRegister } from "@/components/register/RegisterSplit";
import { StatusTag, tagTone } from "@/components/ui/StatusTag";
import type { MissionCard } from "@/lib/data/missions";

/** The status words of the mission lifecycle (the file says "on-hold"). */
const WORD: Record<string, string> = { active: "Active", draft: "Draft", complete: "Complete", "on-hold": "On hold" };

/** A status is the kit tag: a glyph, a word and a tint (never colour alone). */
export function MissionStatus({ status }: { status: string }) {
  return <StatusTag tone={tagTone(status)}>{WORD[status] ?? status}</StatusTag>;
}

const isInvestigation = (m: MissionCard) => m.kind === "investigation";

/** The row's id in the register and in ?mission=: a mission's or initiative's slug (so existing deep links keep
 *  working), an investigation's `inv:<slug>` (an investigation may share a mission's slug). */
export const INV_PREFIX = "inv:";
export const rowId = (m: MissionCard) => (isInvestigation(m) ? `${INV_PREFIX}${m.slug}` : m.slug);

/** The checkpoint count as plain text: "3 of 5", "none", or a dash for an investigation. */
export const checkpointText = (m: MissionCard) => (m.checkpoints ? (m.checkpoints.total ? `${m.checkpoints.done} of ${m.checkpoints.total}` : "none") : "—");

const tasksWord = (n: number) => (n === 0 ? "No open tasks" : `${n} open task${n === 1 ? "" : "s"}`);
export const keyLine = (m: MissionCard) => `${m.project ? `${m.project} · ` : ""}${m.slug}`;

/** Under the title, where the checkpoint and next-step columns are hidden (a narrow list): one line, and only what is filled in. */
function CompactFacts({ m }: { m: MissionCard }) {
  const cp = m.checkpoints?.total ? `${checkpointText(m)} checkpoints` : null;
  if (!cp && !m.next) return null;
  return <small className="mr-compact">{[cp, m.next ? `Next: ${m.next}` : null].filter(Boolean).join(" · ")}</small>;
}

export function MissionRegister({ label, noun, cards, empty }: { label: string; noun: string; cards: MissionCard[]; empty: string }) {
  const reg = useRegister();
  if (!cards.length) return <p className="empty-note">{empty}</p>;
  const row = (m: MissionCard) => reg?.rowProps(rowId(m)) ?? {};
  if (reg?.mode === "page") {
    return (
      <ul className="mr-cards" aria-label={`${label} register`}>
        {cards.map((m) => (
          <li key={m.id} {...row(m)}>
            <p className="mr-card-top">
              <span>{keyLine(m)}</span>
              <MissionStatus status={m.status} />
            </p>
            <RegisterRowLink id={rowId(m)} className="mr-card-title">{m.title}</RegisterRowLink>
            <p className="mr-card-meta">
              <span>{tasksWord(m.tasks.length)}</span>
              {m.checkpoints ? <span>Checkpoints: {checkpointText(m)}</span> : null}
              {m.next ? <span>Next: {m.next}</span> : null}
            </p>
            {m.flags.length ? <span className="mr-flags">{m.flags.map((f) => <Flag key={f.rank} f={f} />)}</span> : null}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <table className="mr-table" aria-label={`${label} register`}>
      <thead>
        <tr>
          <th scope="col">{noun.charAt(0).toUpperCase() + noun.slice(1)}</th>
          <th scope="col" className="mr-st">Status</th>
          <th scope="col" className="mr-num">Open tasks</th>
          <th scope="col" className="mr-cp mr-wide">Checkpoints</th>
          <th scope="col" className="mr-wide">Next step</th>
        </tr>
      </thead>
      <tbody>
        {cards.map((m) => (
          <tr key={m.id} {...row(m)}>
            <td>
              <RegisterRowLink id={rowId(m)} className="mr-title">{m.title}</RegisterRowLink>
              <small className="mr-key">{keyLine(m)}</small>
              <CompactFacts m={m} />
              {m.flags.length ? <span className="mr-flags">{m.flags.map((f) => <Flag key={f.rank} f={f} />)}</span> : null}
            </td>
            <td className="mr-st">
              <MissionStatus status={m.status} />
            </td>
            <td className="mr-num">{m.tasks.length}</td>
            <td className="mr-cp mr-wide">{checkpointText(m)}</td>
            <td className="mr-wide">{m.next ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
