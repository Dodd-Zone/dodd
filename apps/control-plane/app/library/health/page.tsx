// Health (/library/health): one page for what is structurally wrong (Q97, frame 0170).
// The content checks (broken wiki-links, missions with a missing or unknown
// status, session folders missing an artifact, unreviewed old reports, an inbox
// that is not being emptied), the knowledge checks (lessons, known issues,
// session logs, what every session loads) and a preview of the open next steps,
// which have their own tab (/library/next). The checks live in
// lib/data/content-health.ts and lib/data/lessons.ts.
//
// Its old tabs: ?tab=next is /library/next, ?tab=knowledge and /library/knowledge
// come here (they were this page's second half), ?tab=install is System > Versions and updates.

import { redirect } from "next/navigation";
import { Stack } from "@/components/primitives/layout";
import { Text } from "@/components/primitives/text";
import { HealthTab, KnowledgeTab, NextPreview, contentCheckCount, knowledgeCheckCount, settle } from "@/components/library/health-sections";
import { getContentHealth, getNextSteps, STALE_DAYS } from "@/lib/data/content-health";
import { getKnowledgeHealth } from "@/lib/data/lessons";
import { healthTabRedirect } from "@/lib/old-addresses";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function ContentHealthPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const moved = healthTabRedirect(params.tab);
  if (moved) redirect(moved);

  const [health, knowledge, next] = await Promise.all([
    settle("Content scan", getContentHealth),
    settle("Knowledge scan", async () => getKnowledgeHealth()),
    settle("Next-step scan", getNextSteps),
  ]);
  const content = "ok" in health ? contentCheckCount(health.ok) : null;
  const know = "ok" in knowledge ? knowledgeCheckCount(knowledge.ok.report) : null;
  const steps = "ok" in next ? next.ok.total : null;
  return (
    <Stack gap={7} className="jv-page lh-page">
      <p className="kn-summary" aria-label="Summary">
        {content ?? "?"} content check{content === 1 ? "" : "s"} · {know ?? "?"} knowledge check{know === 1 ? "" : "s"} · {steps ?? "?"} open next step{steps === 1 ? "" : "s"}
      </p>
      <details className="st-more lh-about">
        <summary>What these checks cover</summary>
        <Text role="meta" tone="muted">
          Checks the content tier for broken wiki-links, missions without a valid status, session folders missing an artifact, reports left unreviewed and
          inbox items older than {STALE_DAYS} days, then what sessions learn from and load: lessons, known issues and session logs.
        </Text>
      </details>
      <section aria-labelledby="health-content" className="kn-band">
        <h2 id="health-content" className="kn-band-title">
          Content
        </h2>
        {"ok" in health ? <HealthTab report={health.ok} /> : <HealthTab error={health.error} />}
      </section>
      <section aria-labelledby="health-knowledge" className="kn-band">
        <h2 id="health-knowledge" className="kn-band-title">
          Knowledge
        </h2>
        {"ok" in knowledge ? <KnowledgeTab report={knowledge.ok.report} /> : <KnowledgeTab error={knowledge.error} />}
      </section>
      {"ok" in next ? (
        <section aria-label="Next steps" className="kn-band">
          <NextPreview report={next.ok} />
        </section>
      ) : null}
    </Stack>
  );
}

export const metadata = pageMeta("/library/health");
