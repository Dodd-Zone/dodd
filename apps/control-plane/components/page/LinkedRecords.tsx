"use client";

import Link from "next/link";
import { useContext } from "react";
import { PanelSection, TextLink } from "@dodd/ui";
import { RecordLinks } from "./record-context";

interface Linked { what: string; label: string; href?: string | null; /** It is this mission: on the page of a project it opens there. */ mission?: string }

/** What a record belongs to and is made of: what it is on the left, the way there on the right. One without an address is left out. */
export function LinkedRecords({ links, ...at }: { links: readonly Linked[]; level: 2 | 3 }) {
  const here = useContext(RecordLinks);
  const known = links.filter((l) => l.href);
  return known.length ? (
    <PanelSection title="Linked records" {...at}>
      <dl className="dodd-linked">
        {known.map(({ what, label, href, mission }) => {
          const own = mission ? here?.mission(mission) : undefined;
          return <div key={href}><dt>{what}</dt><dd><TextLink as={Link} href={own?.href ?? href!} label={label} {...own?.linkProps} /></dd></div>;
        })}
      </dl>
    </PanelSection>
  ) : null;
}
