// Investigations (/missions/investigations): the investigation workbench (frame 0184), as a
// register or a status board, under Missions (v0.50). It was /library/investigations
// and before that /investigations; both redirect here with their query
// parameters (lib/investigation-routes.ts). The READMEs under
// content/vault/investigations/ hold everything, triage included; the data
// tier (/api/investigations*) is unchanged. ?slug=<slug> selects one.
import { InvestigationsView } from "@/components/investigations/InvestigationsView";
import { PageHeading, PageTabs } from "@/components/ui/PageFrame";
import { INVESTIGATIONS_PATH } from "@/lib/investigation-routes";
import { pageMeta } from "@/lib/page-titles";

export default function MissionInvestigationsPage() {
  return (
    <div className="libpage">
      <header className="libhead">
        <PageHeading
          title="Investigations"
          sub="Open questions and their findings: causes, evidence and what is still open."
          back={{ href: "/missions", label: "Missions" }}
        />
        <PageTabs
          label="Missions views"
          current="investigations"
          tabs={[
            { id: "missions", label: "Missions", href: "/missions" },
            { id: "investigations", label: "Investigations", href: INVESTIGATIONS_PATH },
          ]}
        />
      </header>
      <div className="libpage-body">
        <InvestigationsView />
      </div>
    </div>
  );
}

export const metadata = pageMeta("/missions/investigations");
