// Next steps (/library/next): the unchecked "- [ ]" lines from mission READMEs
// and session summaries, grouped by mission. Was the Health page's "Open next
// steps" tab (/library/health?tab=next redirects here).

import { Stack } from "@/components/primitives/layout";
import { Text } from "@/components/primitives/text";
import { ready, empty } from "@/components/primitives/async";
import { NextTab, settle } from "@/components/library/health-sections";
import { getNextSteps } from "@/lib/data/content-health";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function NextStepsPage() {
  const next = await settle("Next-step scan", getNextSteps);
  return (
    <Stack gap={6} className="jv-page lh-page">
      <Text role="meta" tone="muted">
        The next steps missions and sessions left open: every unchecked line in a mission README or a session summary.
      </Text>
      {"ok" in next ? <NextTab state={next.ok.total ? ready(next.ok) : empty()} /> : <NextTab state={next.error} />}
    </Stack>
  );
}

export const metadata = pageMeta("/library/next");
