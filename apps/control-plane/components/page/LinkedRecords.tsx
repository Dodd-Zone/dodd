"use client";

import Link from "next/link";
import { PanelSection, TextLink } from "@dodd/ui";

/** What a record belongs to and is made of: what it is on the left, the way there on the right. One without an address is left out. */
export function LinkedRecords({ links, ...at }: { links: readonly { what: string; label: string; href?: string | null }[]; level: 2 | 3 }) {
  const known = links.filter((l) => l.href);
  return known.length ? (
    <PanelSection title="Linked records" {...at}>
      <dl className="dodd-linked">
        {known.map(({ what, label, href }) => <div key={href}><dt>{what}</dt><dd><TextLink as={Link} href={href!} label={label} /></dd></div>)}
      </dl>
    </PanelSection>
  ) : null;
}
