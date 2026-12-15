// The Library's heading. Its sections (Library, Lessons, Proposals, Next
// steps, Knowledge, Project context, Health) are separate routes under
// /library, drawn as the Knowledge destination's tabs under the top bar
// (lib/nav.ts, components/shell/TopBar.tsx). Investigations is a Missions
// page (/missions/investigations). Dodd's own install status is System >
// Dodd status (/status).

import { PageHeading } from "@/components/ui/PageFrame";

export function LibraryTabs() {
  return <PageHeading title="Library" />;
}
