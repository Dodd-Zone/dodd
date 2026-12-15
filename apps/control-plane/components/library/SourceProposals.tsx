// The open proposals that start from the source being read (frames 0138 and 0140): the title is the
// link to its review page, with the same status word and glyph as the Review page. Pure.
import React from "react";
import Link from "next/link";
import type { SourceProposal } from "@/lib/source-proposals";

export function SourceProposals({ items }: { items: SourceProposal[] }) {
  if (!items.length) return null;
  return (
    <section className="src-proposals" aria-label="Open proposals for this source">
      <h4>Open in Review</h4>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <Link href={i.href}>{i.title}</Link>
            <span className="rv-chip" data-role={i.role}><span aria-hidden="true">{i.glyph}</span> {i.word}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
