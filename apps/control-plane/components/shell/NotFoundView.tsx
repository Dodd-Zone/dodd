// What the 404 page (app/not-found.tsx) shows: the page heading, the state kit's empty block, and a link to each
// destination the rail shows. Pure markup, so scripts/not-found.selftest.ts can render it.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { NavDestination } from "@/lib/nav";

export function NotFoundView({ places }: { places: NavDestination[] }) {
  return (
    <div className="jv-page not-found">
      <PageHeading title="Page not found" sub="Nothing lives at this address." />
      <EmptyBlock
        title="This address does not match a page"
        actions={
          <Link href="/" className="c-btn c-btn--open">
            <span>Go to Overview</span>
          </Link>
        }
      >
        The page may have moved or never existed. Check the address, or open one of the places below.
      </EmptyBlock>
      <nav aria-label="Places" className="nf-places">
        {places.map((p) => (
          <Link key={p.id} href={p.href} className="c-btn c-btn--secondary">
            <span>{p.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
