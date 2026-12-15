"use client";

// One group of /review/activation, in the register inspector v2 (components/register, R4): a pane beside
// the list from 1241px, a sheet below it, a full page with Back on a phone; the approval in its sticky footer. It shows EVERY member: a new or removed file in full, a
// changed file as a line diff, an unchanged file as one row with its hash (a check: the approved and
// the current command list side by side), both digests, the group's history, and the one approval.
// Nothing is collapsed, because an approval must cover only what was shown (limits: docs/activation.md).
// A check leads with what changed ("1 added · verify.deep" and its command), so a short laptop screen
// shows the change being approved before the confirmation; the full lists follow in execution order.
// The button stays disabled until every diff is on the page and the box is ticked. The click sends
// both digests; a group that moved meanwhile answers `stale` and nothing is written.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { PendingGroup } from "@dodd/activation";
import { Button } from "@/components/ui/Button";
import { RegisterInspector } from "@/components/register/RegisterInspector";
import { RoleTag } from "../RoleTag";
import { LineDiff } from "@/components/ui/LineDiff";
import type { ApprovedGroup } from "@/lib/data/activation";
import { KIND_WORD, STATE_WORD, approvalOf, commandChanges, commandSummary, errorMessage, groupName, lineEndingsOnly, markHidden, reviewCount, shortDigest } from "@/lib/activation-view";

/** A warning line when text holds characters a browser would not show (direction changes, zero-width marks, controls). */
function HiddenWarning({ where, found }: { where: string; found: string[] }) {
  if (!found.length) return null;
  return <p role="alert" className="ac-note ac-hidden-warning">{where} contains invisible or direction-changing characters ({found.join(", ")}). They are shown below as ⟦U+XXXX⟧, so what you read is what the bytes say.</p>;
}

function Members({ g }: { g: PendingGroup }) {
  const rows = g.members ?? [];
  return (
    <div className="ac-members">
      {rows.map((m) => {
        if (m.change === "same") {
          return (
            <p key={m.path} className="ac-same">
              <code>{markHidden(m.path).text}</code> <span>unchanged · {m.bytes} bytes · sha256 <code>{shortDigest(m.currentSha256)}</code></span>
            </p>
          );
        }
        const before = markHidden(m.change === "added" ? "" : (m.approvedText ?? ""));
        const after = markHidden(m.change === "removed" ? "" : (m.currentText ?? ""));
        const path = markHidden(`${m.path} (${m.change})`);
        const found = [...new Set([...before.found, ...after.found, ...path.found])];
        const eolOnly = m.change === "changed" && lineEndingsOnly(m.approvedText ?? "", m.currentText ?? "");
        return (
          <div key={m.path} className="ac-member">
            <HiddenWarning where={`${m.path}`} found={found} />
            {eolOnly ? <p className="ac-note">Only line endings or a final newline changed: the line diff is empty, but the file's bytes (and so its digest) are different.</p> : null}
            <LineDiff path={path.text} before={before.text} after={after.text} />
          </div>
        );
      })}
    </div>
  );
}

/** What a check's change does, first: each changed, added, repeated or removed command by name and in full, and whether the
 *  order changed. Counted as lists, so a reordered list or a repeated command still says what it is (V60-06). */
function CommandSummary({ g }: { g: PendingGroup }) {
  const c = g.commands ?? { approved: [], current: [] };
  const s = commandSummary(c.approved, c.current);
  const verb = g.state === "restore" ? "would be " : "";
  type Line = { label: string; command: string; was?: string };
  const part = (items: Line[], word: string, tone: "added" | "removed") =>
    items.length ? (
      <div key={word} className="ac-summary-part" data-part={tone}>
        <h3>{items.length} {verb}{word} · {items.map((x) => markHidden(x.label).text).join(", ")}</h3>
        <ul>
          {items.map((x, i) => (
            <li key={`${x.label}-${i}`}>
              {x.was != null ? <span className="ac-summary-was">was <code>{markHidden(x.was).text}</code></span> : null}
              <code>{markHidden(x.command).text}</code>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  const parts = [
    part(s.changed.map(({ from, to }) => ({ label: to.label, command: to.command, was: from.command })), "changed", "added"),
    part(s.added, "added", "added"),
    part(s.repeated, "repeated", "added"),
    part(s.removed, "removed", "removed"),
    part(s.unrepeated, "removed (a repeat)", "removed"),
  ].filter(Boolean);
  if (!parts.length && !s.reordered) return null;
  return (
    <section className="ac-summary" aria-label="What changed">
      {parts}
      {s.reordered ? <h3>Order changed · the commands {verb ? "would " : ""}run in a new order</h3> : null}
      <a className="ac-summary-link" href="#ac-command-lists">Full comparison, in execution order ↓</a>
    </section>
  );
}

function Commands({ g }: { g: PendingGroup }) {
  const c = g.commands ?? { approved: [], current: [] };
  const diff = commandChanges(c.approved, c.current);
  const found = [...new Set([...c.approved, ...c.current].flatMap((x) => markHidden(`${x.label} ${x.command}`).found))];
  const list = (title: string, items: typeof c.approved, mark: Set<string>, word: string) => (
    <section className="ac-commands" aria-label={title}>
      <h3>{title}</h3>
      {items.length ? (
        <ol>
          {items.map((x, i) => {
            const changed = mark.has(diff.key(x));
            return (
              <li key={`${x.label}-${i}`} data-change={changed ? word : undefined}>
                <b>{markHidden(x.label).text}{changed ? <span className="ac-badge"> {word === "added" ? "+ added" : "− removed"}</span> : null}</b>
                <code>{markHidden(x.command).text}</code>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="ac-none">None</p>
      )}
    </section>
  );
  // A scrollable region a keyboard can reach (axe scrollable-region-focusable): long commands scroll inside it on a phone.
  return (
    <>
      <HiddenWarning where="This command list" found={found} />
      <div id="ac-command-lists" className="ac-commands-pair" role="region" aria-label="Command lists, in execution order" tabIndex={0}>
        {list(g.state === "restore" ? "Approved now" : "Approved", c.approved, diff.removed, "removed")}
        {list(g.state === "restore" ? "Would be restored" : "Current", c.current, diff.added, "added")}
      </div>
    </>
  );
}

/** Everything the owner reviews in one group, without the router: the files or commands, both digests and the history. */
export function GroupBody({ g }: { g: PendingGroup }) {
  const s = STATE_WORD[g.state];
  return (
    <>
      {g.kind === "check" ? <CommandSummary g={g} /> : null}
      <p className="ac-note">{s.note}</p>
      {g.state === "restore" && g.restore ? <p className="ac-note">Restore to revision {g.restore.toRevision}, requested {g.restore.requestedAt.slice(0, 16).replace("T", " ")}. The diff below is from the approved revision to that one.</p> : null}
      {g.state === "invalid" ? <p role="alert" className="ac-note">{approvalOf(g).blocked}</p> : null}
      {g.kind === "check" ? <Commands g={g} /> : <Members g={g} />}
      <dl className="rv-digests">
        <div><dt>Approved revision{g.approved ? ` ${g.approved.revision}` : ""}</dt><dd><code>{g.approved?.effectiveDigest ?? "none"}</code></dd></div>
        <div><dt>{g.state === "restore" ? "Revision to restore" : "Current"}</dt><dd><code>{(g.state === "restore" ? g.restore?.targetDigest : g.current?.digest) ?? "none"}</code></dd></div>
      </dl>
      <section aria-label={`History for ${groupName(g.group)}`} className="ac-history">
        <h3>History</h3>
        {g.history.length ? (
          <ul>
            {g.history.map((r) => (
              <li key={r.id}><time dateTime={r.at}>{r.at.slice(0, 16).replace("T", " ")}</time> · {r.to ? `revision ${r.to.revision}` : "removal"} · {r.action} · receipt <code>{r.id.slice(0, 12)}</code></li>
            ))}
          </ul>
        ) : (
          <p className="ac-none">Never approved on this machine.</p>
        )}
      </section>
    </>
  );
}

/** The foot of the inspector, without the router: what the button does, the box, the one button and why it is disabled. */
export function ApprovalPanel({ g, rendered, confirmed, busy, done, message, onConfirm, onApprove }: {
  g: PendingGroup; rendered: boolean; confirmed: boolean; busy: boolean; done: boolean; message: string;
  onConfirm: (value: boolean) => void; onApprove: () => void;
}) {
  const approval = approvalOf(g);
  const total = reviewCount(g);
  const files = (g.members ?? []).length;
  const reason = approval.blocked ?? (busy ? "Approving: wait for the result." : !rendered ? "Loading every file." : !confirmed ? `Tick the box to confirm you reviewed ${g.kind === "check" ? "every command" : "every file"}.` : null);
  return (
    <div className="ac-actions">
      <p>{approval.effect} Approval applies on this machine.</p>
      <label className="rv-confirm">
        <input type="checkbox" checked={confirmed} disabled={!!approval.blocked || busy || done} onChange={(e) => onConfirm(e.target.checked)} />
        {g.kind !== "check" && files === 0 ? "I understand nothing of this group will be delivered." : `I reviewed ${g.kind === "check" ? `all ${total} command${total === 1 ? "" : "s"}` : `all ${files} file${files === 1 ? "" : "s"}`}.`}
      </label>
      <Button variant="primary" size="lg" disabled={!!reason || done} reason={reason} onClick={onApprove}>{busy ? "Approving…" : done ? "Approved" : approval.label}</Button>
      {message ? <p role="status" className="ac-message">{message}</p> : null}
    </div>
  );
}

/** Inside ActivationSplit: the split gives it its form and its close. */
export function ActivationInspector({ g, closeHref }: { g: PendingGroup; closeHref: string }) {
  const router = useRouter();
  const approval = approvalOf(g);
  const [rendered, setRendered] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const digests = `${g.current?.digest ?? ""}|${g.approved?.effectiveDigest ?? ""}|${g.restore?.targetDigest ?? ""}`;
  // Every file is on the page once this has run (nothing is collapsed).
  useEffect(() => { setRendered(true); }, []);
  // The page is a different review as soon as a digest differs: start again from nothing ticked. The message stays
  // (a stale answer must still be readable after the page reloads its digests); another group clears it.
  useEffect(() => () => { setConfirmed(false); setDone(false); }, [g.group, g.state, digests]);
  useEffect(() => () => setMessage(""), [g.group, g.state]);

  async function approve() {
    if (approval.blocked || busy || done || !rendered || !confirmed) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/activation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(approval.body) });
      const result = (await response.json().catch(() => ({}))) as { error?: string; code?: string; alreadyApproved?: boolean; revision?: number };
      if (!response.ok) {
        setMessage(errorMessage(result.code, result.error ?? ""));
        if (result.code === "stale") router.refresh();
      } else {
        // The group leaves the list, so the answer is shown by the page: /review/activation?approved=<group>&revision=<n>.
        setDone(true);
        router.push(`${closeHref}?${new URLSearchParams({ approved: g.group, revision: String(result.revision ?? ""), ...(result.alreadyApproved ? { already: "1" } : {}) })}`);
      }
    } catch {
      setMessage(errorMessage(undefined, ""));
    } finally {
      setBusy(false);
    }
  }

  const s = STATE_WORD[g.state];
  return (
    <RegisterInspector
      recordKey={KIND_WORD[g.kind]}
      tag={<RoleTag role={s.role} glyph={s.glyph} word={s.word} />}
      title={groupName(g.group)}
      meta={g.approved ? `approved revision ${g.approved.revision} in effect` : "never approved"}
      actions={<ApprovalPanel g={g} rendered={rendered} confirmed={confirmed} busy={busy} done={done} message={message} onConfirm={setConfirmed} onApprove={approve} />}
    >
      <div className="ac-body">
        <GroupBody g={g} />
      </div>
    </RegisterInspector>
  );
}

/** A read-only inspector for a group that is approved and has nothing waiting: what History links open. It has no action. */
export function HistoryInspector({ a }: { a: ApprovedGroup }) {
  const name = groupName(a.group);
  return (
    <RegisterInspector recordKey={KIND_WORD[a.kind]} title={name} meta={<>{KIND_WORD[a.kind]} · approved revision {a.revision}{a.removed ? " (removal)" : ""}</>}>
      <div className="ac-body">
      <p className="ac-note">{a.removed ? "Its removal was approved: nothing of it is delivered." : "Nothing waits for this group: the working files are what was approved."} This view only shows the record; to change what is delivered, edit the group and approve it here.</p>
      {a.members?.length ? (
        <ul className="ac-set" aria-label="Approved files">
          {a.members.map((m) => <li key={m.path}><code>{markHidden(m.path).text}</code><span className="ac-set-meta">{m.bytes} bytes · sha256 <code>{shortDigest(m.sha256)}</code></span></li>)}
        </ul>
      ) : null}
      {a.commands?.length ? (
        <ol className="ac-set-commands" aria-label="Approved commands">
          {a.commands.map((c, i) => <li key={`${c.label}-${i}`}><b>{markHidden(c.label).text}</b><code>{markHidden(c.command).text}</code></li>)}
        </ol>
      ) : null}
      <dl className="rv-digests">
        <div><dt>Approved revision {a.revision}, {a.origin}, {a.approvedAt.slice(0, 16).replace("T", " ")}</dt><dd><code>{a.digest}</code></dd></div>
      </dl>
      <section aria-label={`History for ${name}`} className="ac-history">
        <h3>History</h3>
        <ul>
          {a.history.map((r) => (
            <li key={r.id}><time dateTime={r.at}>{r.at.slice(0, 16).replace("T", " ")}</time> · {r.to ? `revision ${r.to.revision}` : "removal"} · {r.action} · receipt <code>{r.id.slice(0, 12)}</code></li>
          ))}
        </ul>
      </section>
      </div>
    </RegisterInspector>
  );
}

/** ?group= names nothing that waits or was approved: say so, rather than showing no inspector at all. */
export function MissingGroupInspector({ group }: { group: string }) {
  return (
    <RegisterInspector title="Nothing found" meta={group}>
      <p role="status" className="ac-body">Nothing waits for approval under {group}, and it has no approval record. It may already have been approved and then removed, or the link is mistyped.</p>
    </RegisterInspector>
  );
}
