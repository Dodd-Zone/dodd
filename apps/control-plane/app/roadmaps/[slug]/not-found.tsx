// A roadmap address with no roadmap behind it: HTTP 404 (the page calls
// notFound()), with the roadmap's own heading and a way back to the list.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";

export default function RoadmapNotFound() {
  return (
    <div className="rm-page">
      <PageHeading title="Roadmap not found" back={{ href: "/roadmaps", label: "Roadmaps" }} />
      <EmptyBlock
        title="No roadmap at this address"
        actions={
          <Link href="/roadmaps" className="a-link">
            ← Back to Roadmaps
          </Link>
        }
      >
        It may have been renamed or removed. Each roadmap is a folder under <code>content/roadmaps/</code>.
      </EmptyBlock>
    </div>
  );
}
