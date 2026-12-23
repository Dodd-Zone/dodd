// The 404 of a pack's pages (/packs/<pack>, /packs/<pack>/<page>), in the shell:
// the pack or the page is not installed here. It points back to System > Versions and
// updates, where every installed pack is listed.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";

export default function PackNotFound() {
  return (
    <div className="sys">
      <PageHeading title="Pack page not found" trail={[{ href: "/system?tab=versions", label: "Versions and updates" }]} />
      <div className="sys-body">
        <div className="pulse-page pk-hosted">
          <EmptyBlock
            title="No installed pack has this page"
            actions={
              <Link href="/system?tab=versions" className="c-btn c-btn--open">
                <span>Open Versions and updates</span>
              </Link>
            }
          >
            The pack is not installed on this machine, or it has no page at this address. A pack page goes away when its pack is removed; a pack that is turned off is still in the list.
          </EmptyBlock>
        </div>
      </div>
    </div>
  );
}
