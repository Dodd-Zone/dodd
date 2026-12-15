// The 404 of a pack's pages (/packs/<pack>, /packs/<pack>/<page>), in the shell:
// the pack or the page is not installed here. It points back to System > Packs,
// where every installed pack is listed, and to Dodd status.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";

export default function PackNotFound() {
  return (
    <div className="sys">
      <PageHeading title="System" sub="Pack page not found" back={{ href: "/packs", label: "Packs" }} />
      <div className="sys-body">
        <div className="pulse-page pk-hosted">
          <EmptyBlock
            title="No installed pack has this page"
            actions={
              <>
                <Link href="/packs" className="c-btn c-btn--open">
                  <span>Open Packs</span>
                </Link>
                <Link href="/status" className="c-btn c-btn--secondary">
                  <span>Dodd status</span>
                </Link>
              </>
            }
          >
            The pack is not installed on this machine, or it has no page at this address. A pack page goes away when its pack is removed; a pack that is turned off still has its About.
          </EmptyBlock>
        </div>
      </div>
    </div>
  );
}
