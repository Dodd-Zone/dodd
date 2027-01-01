// POST /api/proposals  body { cid, action, title?, summary?, into?, force?, again?, note?, expected?, expectedInto?, expectedSent?, expectedText? }
//   preview the issue text "issue" would post, the repo, and the leak scan's findings; `earlier`: an
//           attempt to post it that has no recorded result, with what to look at first
//   issue   opens a GitHub issue in the core repo from the proposal (title and summary
//           edits applied). An owner click only: a request that is not the dashboard
//           page's own (curl, an agent's fetch, a script) gets 403 browser-only, so an
//           agent can never post, and so never force. The text is leak-scanned first:
//           on a work install any finding refuses (422); elsewhere the first try
//           returns 409 with the findings, and a second click with force: true posts it.
//           While an earlier attempt has no recorded result (the issue may exist), 409 with
//           `again`, the attempt's id: sent back after the owner has confirmed it, it posts.
//   task    makes a Dodd task (project: the source mission) and records its id
//   lesson  queues it as a lesson candidate (decided in Review)
//   merge   folds it into proposal `into` (its mentions count for that one)
//   reject  keeps it as rejected, so it is not offered again; `note` is the reason, at most 800
//           characters, and the dashboard page's own request is recorded as decidedBy "me"
//   done    it is already built: `note` says where (a PR, a release, a file). Also for an
//           idea already sent to an issue or a task; expectedSent is the digest such a one was shown with.
// expected (merge also: expectedInto, for the idea it goes into): the digests the item was shown
// with. When the stored one differs, 409 with `reason` (changed, or decided with `at`) and nothing is
// done; without them the item is taken as it is stored. preview answers with expectedText, and issue
// with that value posts exactly the previewed text or nothing.
// docs/shipping.md, "Ideas from sessions".

import { proposalDecided, recordingDecision } from "@/lib/review-record";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { assertShown, issueDigest, markProposalDone, mergeProposal, proposalIssue, proposalToIssue, proposalToLesson, proposalToTask, readProposals, rejectProposal, unansweredPosting } from "@dodd/lessons";
import { parseSessionPath } from "@dodd/lessons/session-roots";
import { TaskValidationError } from "@dodd/tasks";
import { WORKSPACE_ROOT } from "@/lib/config";
import { instanceOf, proposalsRepo, runGh, scanText } from "@/lib/data/proposals";
import { ofSystem, why, writeError } from "@/lib/data/read-error";
import { STAGING_REFUSED, isStaging } from "@/lib/staging";
import { taskStore } from "@/lib/data/tasks";
import { sameOriginBrowserRequest } from "@/lib/dashboard-request";
import { invalidateLinkCache } from "@/lib/links";
import { decidedAt, digestField, shownStateResponse } from "@/lib/review-refusal";
import { makeLogger } from "@/lib/logger";

const log = makeLogger("proposals");
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The list itself was refused, not the task that an idea becomes. */
const ofIdeas = (err: unknown) => (err as { code?: string }).code === "QUEUE_LOCKED" || /[\\/]\.dodd[\\/]proposals[\\/]/.test(String((err as NodeJS.ErrnoException).path ?? ""));

export async function POST(req: Request) {
  return recordingDecision(decide, proposalDecided)(req, undefined);
}

async function decide(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  // Posting to GitHub (and forcing past the leak scan) is the owner's click on the Review page.
  if (body.action === "issue" && !sameOriginBrowserRequest(req)) {
    return NextResponse.json({ error: "Opening a GitHub issue from a proposal is a click on the dashboard's Review page (/review). Agents can make it a task or leave it pending.", code: "browser-only" }, { status: 403 });
  }
  const cid = str(body.cid);
  if (!cid) return NextResponse.json({ error: "cid is required" }, { status: 400 });
  let item: ReturnType<typeof readProposals>["items"][number] | undefined;
  try {
    item = readProposals(WORKSPACE_ROOT).items.find((i) => i.cid === cid);
  } catch (err) {
    // Said in words: an answer without them would leave open whether something was decided. A damaged list has words of its own on the page (lib/review-decision.ts).
    log.error("the ideas could not be read", { cid, error: (err as Error).message });
    return NextResponse.json({ error: ofSystem(err) ? `The list of ideas can't be read: ${why(err)}. Check .dodd/proposals/queue.json, then try again.` : (err as Error).message }, { status: 500 });
  }
  let expected: string | undefined, expectedInto: string | undefined, expectedSent: string | undefined, expectedText: string | undefined;
  try {
    [expected, expectedInto, expectedSent, expectedText] = ["expected", "expectedInto", "expectedSent", "expectedText"].map((field) => digestField(body, field));
    if (expectedSent && body.action !== "done") return NextResponse.json({ error: "expectedSent is for the action done" }, { status: 400 });
    assertShown("proposal", item, expected); // every write below compares again, on what it reads itself
    assertShown("sent-proposal", item, expectedSent);
  } catch (err) {
    const shown = shownStateResponse(err);
    if (shown) return shown;
    throw err;
  }
  if (!item) return NextResponse.json({ error: `no proposal ${cid}` }, { status: 404 });
  // An idea sent to an issue or a task can still be marked done; every other action needs it pending.
  const open = item.status === "pending" || (body.action === "done" && (item.status === "issue" || item.status === "task"));
  if ((item.status as string) === "deferred") return NextResponse.json({ error: "This idea is held back over the weekly limit. To decide it now, offer it first: proposals.mjs admit <cid>. Nothing was done." }, { status: 409 });
  if (!open) return NextResponse.json({ error: `already ${item.status}`, ...decidedAt(item.decided) }, { status: 409 });
  const title = str(body.title);
  const summary = str(body.summary);
  let made: string | undefined;
  try {
    switch (body.action) {
      case "preview": {
        // What "issue" would post, and what the leak scan says about it. Changes nothing.
        const inst = instanceOf();
        const issue = proposalIssue(item, { title, summary, instance: inst?.name, instanceKind: inst?.kind ?? null });
        const s = scanText(`${issue.title}\n\n${issue.body}`);
        const repo = proposalsRepo();
        return NextResponse.json({ ...issue, repo, findings: s.findings, lines: s.lines, work: inst?.kind === "work", expectedText: issueDigest({ repo, ...issue }), earlier: unansweredPosting(item, repo) });
      }
      case "issue": {
        if (isStaging()) return NextResponse.json({ error: STAGING_REFUSED }, { status: 403 });
        if (expected && !expectedText) return NextResponse.json({ error: "expectedText (from the preview that was read) is required with expected" }, { status: 400 });
        const inst = instanceOf();
        try {
          const r = proposalToIssue(WORKSPACE_ROOT, cid, { repo: proposalsRepo(), runGh, scan: scanText, instanceKind: inst?.kind ?? null, force: body.force === true, title, summary, instance: inst?.name, expected, expectedText, again: str(body.again) });
          log.info("proposal issue opened", { cid, url: r.outcome?.ref });
          return NextResponse.json(r);
        } catch (e) {
          const msg = (e as Error).message;
          const unknown = e as { code?: string; attempt?: string };
          if (unknown.code === "POSTING_UNKNOWN") return NextResponse.json({ error: msg, again: unknown.attempt }, { status: 409 });
          if (/work install/.test(msg)) return NextResponse.json({ error: msg }, { status: 422 });
          if (/confirm to post anyway/.test(msg)) return NextResponse.json({ error: msg, needsConfirm: true }, { status: 409 });
          throw e;
        }
      }
      case "task": {
        try {
          // Made in the queue's lock, from the idea as it is stored then: one task, with the text that was checked.
          const decided = proposalToTask(WORKSPACE_ROOT, cid, (item) => {
            // Made by a try that could not write the list: no second one.
            const whole = `proposal:${cid}`, source = whole.length <= 200 ? whole : `proposal:${createHash("sha256").update(cid).digest("hex")}`;
            made = taskStore().list().find((task) => task.source === source)?.id;
            if (made) return made;
            // The task's project: the session's mission, else "dodd" (an idea from outside a
            // session folder).
            const mission = parseSessionPath(item.source.path)?.parent.slug ?? /^missions\/([^/]+)\//.exec(item.source.path)?.[1];
            const sources = [item.source, ...(item.mentions ?? [])].map((m) => `- [[${m.path.replace(/\.md$/i, "")}]]`).join("\n");
            return made = taskStore().create(
              { title: (title ?? item.draft.title).slice(0, 200), project: (mission ?? "dodd").slice(0, 120), source },
              `An improvement idea from a session (layer: ${item.draft.layer}).\n\n${summary ?? item.draft.summary}\n\nRaised in:\n${sources}\n`,
            ).id;
          }, { expected });
          invalidateLinkCache();
          return NextResponse.json(decided);
        } catch (e) {
          if (e instanceof TaskValidationError) return NextResponse.json({ error: e.message, issues: e.issues }, { status: 400 });
          throw e;
        }
      }
      case "lesson":
        return NextResponse.json(proposalToLesson(WORKSPACE_ROOT, cid, { title, summary }, { expected }));
      case "merge": {
        const into = str(body.into);
        if (!into) return NextResponse.json({ error: "into (a proposal cid) is required" }, { status: 400 });
        if (expected && !expectedInto) return NextResponse.json({ error: "expectedInto (the other idea's digest) is required with expected" }, { status: 400 });
        return NextResponse.json(mergeProposal(WORKSPACE_ROOT, cid, into, { expected, expectedInto }));
      }
      case "reject":
        return NextResponse.json(rejectProposal(WORKSPACE_ROOT, cid, str(body.note) ?? "", { expected, ...(sameOriginBrowserRequest(req) ? { decidedBy: "me" } : {}) }));
      case "done":
        return NextResponse.json(markProposalDone(WORKSPACE_ROOT, cid, { note: str(body.note) ?? "", ref: str(body.ref) ?? "", expected, expectedSent }));
      default:
        return NextResponse.json({ error: "action must be issue, task, lesson, merge, reject or done" }, { status: 400 });
    }
  } catch (err) {
    const shown = shownStateResponse(err);
    if (shown) return shown;
    const msg = (err as Error).message;
    // "has no token for it": the Proposals gh account is not signed in (lib/proposals-gh.ts); nothing was posted.
    // The system's own words name a path, which can hold any of these.
    if (!ofSystem(err) && /^no proposal|already|required|must be at most|cannot|no core repo|has no token for it/.test(msg)) return NextResponse.json({ error: msg }, { status: 400 });
    log.error("an idea could not be decided", { cid, action: String(body.action), error: msg });
    if (made && (ofSystem(err) || ofIdeas(err))) return NextResponse.json({ error: `The task ${made} is made, but ${writeError("the list of ideas", err).replace(/\.$/, "")}: no second task is made.` }, { status: 500 });
    return NextResponse.json({ error: writeError(body.action === "task" && !ofIdeas(err) ? "The task's file" : "The list of ideas", err) }, { status: 500 });
  }
}
