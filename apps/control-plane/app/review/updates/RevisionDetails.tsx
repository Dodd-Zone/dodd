"use client";

// The digests behind a review (frames 0095, 0096): closed until asked for, in an
// Inspector that is a side panel on a wide screen, a sheet at 1240px and below
// and a full page on a phone. Digests wrap; they are never cut off.
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Inspector } from "@/components/ui/Inspector";

export function RevisionDetails({ title, digests }: { title: string; digests: { label: string; value: string }[] }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" icon="chevron" className="rv-disclosure" aria-expanded={open} onClick={() => setOpen(true)}>Inspect revision details</Button>
    <Inspector title="Revision details" meta={title} open={open} onClose={() => setOpen(false)} closeLabel="Back">
      <dl className="rv-digests">
        {digests.map((d) => <div key={d.label}><dt>{d.label}</dt><dd><code>{d.value}</code></dd></div>)}
      </dl>
    </Inspector>
  </>;
}
