// /review/activation, Review's Activation tab: what Dodd delivers (skills, Stop-hook checks, project apps)
// waits here for the owner's approval, and the approved revision stays in effect meanwhile. Register +
// inspector (frame 0166; phone 0167): the groups that wait on the left, the selected one on the right with
// every file, both digests, its history and the one approval in a footer that stays in view (B10). Below
// the register: what is not delivered and this machine's approvals. docs/activation.md. The page reads
// fresh; opening it writes nothing.

import Link from "next/link";
import { EmptyBlock, ErrorBlock } from "@/components/ui/StateBlocks";
import { PageHeading } from "@/components/ui/PageFrame";
import { getReviewIndex } from "@/lib/data/review";
import { ReviewTabs } from "../ReviewTabs";
import { GROUP_KEY } from "@dodd/activation";
import { getActivationView, getApprovedGroup, type ActivationView } from "@/lib/data/activation";
import { KIND_WORD, PROBLEM_WORD, groupName, pickRow, receiptTitle, rowHref, rowId } from "@/lib/activation-view";
import { redirect } from "next/navigation";
import { ActivationSplit } from "./ActivationSplit";
import { RoleTag } from "../RoleTag";
import { ApproveCurrentSet } from "./ApproveCurrentSet";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

const HISTORY_SHOWN = 20;

export default async function ActivationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  // ?group=<key>|<state> names one row. An older link (?group=<key>&state=<state>, or a group alone, as the
  // project page and older Review links write it) is sent to the row it means, or the group's first row.
  const wantRow = one(params.group);
  const wantGroup = wantRow?.split("|")[0];
  let view: ActivationView | null = null;
  let failure = "";
  try {
    view = getActivationView();
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const index = await getReviewIndex().catch(() => null);
  const waiting = view?.status === "ok" ? view.pending.length : null;
  const heading = (
    <>
      <PageHeading
        title="Review"
        sub={<>Activation{waiting != null ? ` · ${waiting} group${waiting === 1 ? "" : "s"} wait${waiting === 1 ? "s" : ""}` : ""} · approval applies on this machine</>}
      />
      <ReviewTabs current="activation" counts={{ needs: index?.needs.length ?? null, activation: view?.status === "none" ? "setup" : view?.status === "corrupt" ? "paused" : waiting, history: index?.history.length ?? null }} />
    </>
  );
  if (!view) {
    return (
      <section aria-label="Activation" className="jv-page rv-page ac-page">
        {heading}
        <ErrorBlock title="Activation could not be read" label="Could not load">{failure}</ErrorBlock>
      </section>
    );
  }
  // The answer to an approval just made: the group left the list, so the page says what happened.
  const approvedKey = one(params.approved);
  const approvedRevision = Number(one(params.revision));
  const notice = approvedKey === "set" ? "The current set is approved on this machine. Each change now waits here for its own approval." : approvedKey && GROUP_KEY.test(approvedKey) && Number.isSafeInteger(approvedRevision)
    ? one(params.already) ? `${approvedKey.replace(":", " ")} was already approved (another tab or window): nothing was written again.` : `Approved ${approvedKey.replace(":", " ")}: revision ${approvedRevision}. Dodd delivers it from now on, on this machine.`
    : null;
  if (wantGroup && view.status === "ok") {
    const row = pickRow(view.pending, wantRow, one(params.state));
    if (row && rowId(row) !== wantRow) redirect(rowHref(row));
  }
  // A History link names a group that nothing waits for: show its record, read-only.
  const approved = wantGroup && view.status === "ok" && !view.pending.some((g) => g.group === wantGroup) ? getApprovedGroup(wantGroup) : null;
  const receipts = [...view.receipts].sort((a, b) => b.at.localeCompare(a.at)).slice(0, HISTORY_SHOWN);
  const extras = (
    <>
      {view.held.length ? (
        <section aria-label="Not delivered" className="ac-held">
          <h2>Not delivered</h2>
          <ul>
            {view.held.map((h) => (
              <li key={h.key}><b>{groupName(h.key)}</b> <span>{h.reason === "alias" ? "is a link to another skill folder" : h.reason === "outside-root" ? "is a link that points outside the skill folders" : PROBLEM_WORD[h.reason] ?? h.reason}. Dodd does not deliver a linked folder.</span></li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-label="Activation history" className="ac-history-page">
        <h2>History</h2>
        {receipts.length ? (
          <ul className="rv-list" aria-label="Approvals on this machine">
            {receipts.map((r) => (
              <li key={r.id} className="rv-row ac-receipt" data-kind="activation-receipt">
                <Link href={`/review/activation?${new URLSearchParams({ group: r.group })}`} className="rv-row-title">{receiptTitle(r)}</Link>
                <RoleTag role="ok" glyph="✓" word={r.action === "baseline" ? "Baseline" : r.action === "restore" ? "Restored" : "Approved"} />
                <span className="rv-row-detail">{KIND_WORD[r.kind]} · receipt {r.id.slice(0, 12)}</span>
                <time className="rv-row-when" dateTime={r.at}>{r.at.slice(0, 16).replace("T", " ")}</time>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyBlock title="No approvals yet on this machine">An approval you make here is recorded as a receipt and listed under History.</EmptyBlock>
        )}
      </section>
    </>
  );
  return (
    <section aria-label="Activation" className={`jv-page rv-page ac-page${view.status === "ok" ? " rv-screen" : ""}`}>
      {heading}
      {notice ? <p role="status" className="rv-note ac-message">{notice}</p> : null}
      {view.status === "none" ? (
        <p role="alert" className="rv-note">Activation is paused on this machine: no Dodd-managed skill is delivered, no Stop-hook check runs and no project app is served until you approve the current set below, once. After that, each change waits here for its own approval.</p>
      ) : null}
      {view.status === "corrupt" ? (
        <p role="alert" className="rv-note">The activation state is damaged ({view.error}). Nothing of these kinds is delivered. Check the recent commits, then approve the current set below; the damaged file is kept beside the new one.</p>
      ) : null}
      {view.preview && view.status !== "ok" ? <ApproveCurrentSet set={view.preview} damaged={view.status === "corrupt"} /> : null}
      {view.status === "ok" ? (
        <ActivationSplit
          groups={view.pending}
          approved={approved}
          empty={
            <EmptyBlock title="Nothing waits for approval">
              Every skill, check and app Dodd manages is at its approved revision. An edit by any tool appears here, and the approved revision stays in effect until you approve it.
            </EmptyBlock>
          }
          after={extras}
        />
      ) : extras}
    </section>
  );
}

export const metadata = pageMeta("/review/activation");
