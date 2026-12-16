// One lesson change waiting for approval (frames 0099 and 0129): what is live now beside what
// is proposed, the evidence behind it, how it would reach sessions, and the approval with its
// one line of scope (rule D2). Server-safe; the approval itself is the client ApproveLesson.
// Pure of the data layer so scripts/lessons-frame.selftest.ts can render it.
import React from "react";
import Link from "next/link";
import { ID_RE, type ActivationRecord, type PendingReview } from "@dodd/lessons";
import { deliveryPair } from "@/lib/lesson-delivery";
import { ApproveLesson } from "@/components/library/LessonApproval";
import { SourcePath, type SourcePathProps } from "@/components/library/SourcePath";
import { StatusTag, type TagTone } from "@/components/ui/StatusTag";

/** Tones match the Review list (v0.61 S4): a proposal to decide is to do (○); a withheld lesson is blocked. */
export const PENDING_KIND: Record<PendingReview["kind"], { word: string; tone: TagTone; text: string }> = {
  new: { word: "New lesson", tone: "todo", text: "Not injected until approved." },
  change: { word: "Changed", tone: "todo", text: "Sessions get the approved version until this change is approved." },
  removal: { word: "Removal", tone: "todo", text: "Deleted or renamed: the approved version stays active until the removal is approved." },
  damaged: { word: "Withheld", tone: "blocked", text: "Its approval record is damaged: the lesson is withheld until it is approved again." },
  "too-large": { word: "Too large", tone: "blocked", text: "Over 64 KB: withheld, and it cannot be approved until it is shortened." },
};

const shown = (v: unknown) => (v === null || v === undefined ? "(none)" : typeof v === "string" ? v : JSON.stringify(v));
const field = (r: ActivationRecord | null, f: string) => (r ? shown((r as unknown as Record<string, unknown>)[f]) : null);

export function PendingLesson({ review, evidence, disabled }: { review: PendingReview; evidence: SourcePathProps[]; disabled: boolean }) {
  const p = review;
  const kind = PENDING_KIND[p.kind];
  const delivery = deliveryPair(p);
  const liveNow = p.approved && p.kind !== "new" ? "Live now: the approved version" : "Live now: nothing";
  return (
    <section id={p.id} aria-label={`Pending change to ${p.id}`} className="ll-pending">
      <header className="ll-pending-head">
        <p className="ll-pending-key">
          <code>{p.id}</code>
          <StatusTag tone={kind.tone}>{kind.word}</StatusTag>
          {p.approvedAt ? <span>Last approved {p.approvedAt.slice(0, 16).replace("T", " ")}</span> : null}
        </p>
        <h3 className="ll-pending-title">{p.title}</h3>
        <p className="ll-pending-note">{kind.text}</p>
      </header>

      <div className="ll-pending-grid">
        <div className="ll-pending-main">
          {p.changed.length && !p.approved ? (
            // Nothing was approved to compare with: say so once, and give the proposed values the width.
            <section className="ll-panel" aria-label={`Proposed, ${p.id}`}>
              <h4>
                Proposed <span>No approved version</span>
              </h4>
              <table className="ll-diff" data-fresh="">
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Proposed</th>
                  </tr>
                </thead>
                <tbody>
                  {p.changed.map((f) => (
                    <tr key={f}>
                      <th scope="row">
                        <code>{f}</code>
                      </th>
                      <td data-side="Proposed">
                        <pre>{field(p.current, f) ?? (p.errors.length ? "(does not validate)" : "(not set)")}</pre>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : p.changed.length ? (
            <section className="ll-panel" aria-label={`Approved against proposed, ${p.id}`}>
              <h4>
                Approved against proposed <span>{liveNow}</span>
              </h4>
              <table className="ll-diff">
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Approved (live)</th>
                    <th scope="col">Proposed</th>
                  </tr>
                </thead>
                <tbody>
                  {p.changed.map((f) => (
                    <tr key={f}>
                      <th scope="row">
                        <code>{f}</code>
                      </th>
                      <td data-side="Approved (live)">
                        <pre>{field(p.approved, f) ?? "(not approved)"}</pre>
                      </td>
                      <td data-side="Proposed">
                        <pre>{field(p.current, f) ?? (p.errors.length ? "(does not validate)" : "(deleted)")}</pre>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          <section className="ll-panel" aria-label={`Evidence for ${p.id}`}>
            <h4>
              Evidence <span>{evidence.length} source{evidence.length === 1 ? "" : "s"}</span>
            </h4>
            {evidence.length ? (
              <ul className="ll-evidence">
                {evidence.map((s, i) => (
                  <li key={`${s.label}-${i}`}>
                    <SourcePath {...s} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ll-quiet">This lesson names no source.</p>
            )}
            {p.kind !== "removal" && ID_RE.test(p.id) ? <Link href={`/library?item=${encodeURIComponent(`vault/lessons/${p.id}/README.md`)}`}>Open the lesson file</Link> : null}
          </section>
        </div>
        <aside className="ll-pending-side" aria-label={`How ${p.id} is delivered`}>
          <section className="ll-panel" aria-label={`Delivery of ${p.id}`}>
            <h4>
              Live now <span>{delivery.live.word}</span>
            </h4>
            <p>{delivery.live.text}</p>
            <h4 className="ll-after">
              After approval <span>{delivery.after.word}</span>
            </h4>
            <p>{delivery.after.text}</p>
          </section>
          <p className="ll-quiet">
            Current <code>{p.currentDigest ?? "none"}</code> · approved <code>{p.approvedDigest ?? "none"}</code>
          </p>
        </aside>
      </div>

      {p.errors.length ? <p role="alert" className="ll-pending-alert">Fix the lesson file before approving it: {p.errors.join("; ")}</p> : null}
      <ApproveLesson id={p.id} kind={p.kind} currentDigest={p.currentDigest} approvedDigest={p.approvedDigest} disabled={disabled} />
    </section>
  );
}
