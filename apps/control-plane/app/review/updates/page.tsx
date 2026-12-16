// /review/updates: one knowledge update (frames 0095/0096) and its technical workstation (?mode=workstation,
// frame 0162), under Review since v0.53 (Q84). The old address /library/project-context/updates redirects here
// (next.config.mjs).
import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { getReviewIndex } from "@/lib/data/review";
import { activationTab } from "@/lib/review-index";
import { ReviewTabs } from "../ReviewTabs";
import { createProjectContextService, ProjectContextError } from "@dodd/project-context";
import { WORKSPACE_ROOT } from "@/lib/config";
import { ApplyUpdate, RelatedRestoreUpdate, ReconcileUpdate, RestoreUpdate } from "./ApplyUpdate";
import { ReviewView, digestRows, stateMessage } from "./ReviewView";
import { Workstation } from "./Workstation";
import { RevisionDetails } from "./RevisionDetails";
import { applyBlock, restoreOffer, reviewState, toReviewModel } from "@/lib/review-state";
import { contentRef } from "@/lib/data/source-paths";
import { FilePath } from "./FilePath";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";
export default async function UpdateReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (key: string) => typeof params[key] === "string" ? params[key] as string : "";
  const project = one("project"), proposalId = one("proposalId");
  let update: ReturnType<ReturnType<typeof createProjectContextService>["getUpdate"]> | undefined;
  let error = "";
  try { if (project && proposalId) update = createProjectContextService({ workspaceRoot: WORKSPACE_ROOT }).getUpdate({ project, proposalId }); }
  catch (e) { error = e instanceof ProjectContextError ? e.message : "The proposal could not be read safely."; }
  const model = update && toReviewModel(update);
  const restore = model && restoreOffer(model);
  // ?mode=workstation is the technical workstation (frame 0100) of the same proposal and decision.
  const workstation = one("mode") === "workstation";
  const here = new URLSearchParams({ project, proposalId });
  const decision = model && <>
    {model.status === "interrupted" && model.kind === "related" && <section className="rv-card rv-reconcile" aria-labelledby="rv-reconcile"><h2 id="rv-reconcile">Reconcile interrupted transaction</h2><ReconcileUpdate project={model.project} proposalId={model.id} /></section>}
    <section className="rv-card rv-decision" aria-labelledby="rv-decision"><h2 id="rv-decision">Apply decision</h2>
      <ApplyUpdate key={`${model.project}:${model.id}:${model.setDigest}`} project={model.project} proposalId={model.id} digest={model.setDigest} blocked={applyBlock(model)} files={model.files.length} />
    </section>
    {restore && <details className="rv-card rv-more" open={model.status === "interrupted"}><summary>Restore previous {restore === "single" ? "version" : "versions"}</summary>
      {restore === "single" ? <RestoreUpdate key={`${model.id}:${model.currentSetDigest}`} project={model.project} proposalId={model.id} digest={model.currentSetDigest} />
        : <RelatedRestoreUpdate key={`${model.id}:${model.currentSetDigest}`} project={model.project} proposalId={model.id} digest={model.currentSetDigest} />}
    </details>}
  </>;
  const note = model && stateMessage(model, reviewState(model));
  const index = await getReviewIndex().catch(() => null);
  return <section aria-label="Knowledge update review" className={`jv-page rv-page rv-update${model && workstation ? " rv-wide" : ""}`}>
    <PageHeading title="Review" sub={`Knowledge update${model ? ` · ${model.project} · ${model.id.slice(0, 8)}${workstation ? " · workstation" : ""}` : ""}`} back={{ href: "/review", label: "Review" }} />
    <ReviewTabs current="needs" counts={{ needs: index?.needs.length ?? null, activation: index ? activationTab(index.needs, index.needs.filter((i) => i.kind === "activation").length) : null, history: index?.history.length ?? null }} />
    <nav aria-label="Where this update belongs" className="rv-crumbs">
      <Link className="rv-back" href="/review">← Needs decision</Link>
      {project ? <Link href={`/library/project-context?${new URLSearchParams({ project })}`}>Project context</Link> : null}
    </nav>
    {!project || !proposalId ? <EmptyBlock title="No knowledge update chosen" actions={<Link className="c-btn" href="/review">Back to Needs decision</Link>}>Open an update from Review's Needs decision list.</EmptyBlock> : error ? <><h2 className="rv-title">Review knowledge update</h2><p role="alert">{error}</p></> : model && workstation ? <Workstation
      model={model}
      documentHref={`/review/updates?${here}`}
      digests={digestRows(model)}
      message={note ? <p role={note.role} className="rv-state-message">{note.text}</p> : null}
    >{decision}</Workstation> : model ? <ReviewView
      model={model}
      details={<div className="rv-tools"><RevisionDetails title={`${model.project} · ${model.id.slice(0, 8)}`} digests={digestRows(model)} /><Link className="c-btn rv-workstation" href={`/review/updates?${here}&mode=workstation`}>Open the technical workstation</Link></div>}
      renderPath={(path) => <FilePath {...contentRef(path)} />}
    >
      {decision}
    </ReviewView> : null}
  </section>;
}

export const metadata = pageMeta("/review/updates");
