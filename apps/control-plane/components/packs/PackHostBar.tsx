// The frame that a pack's own pages share (0188, 0181): the pack and its version, and About and its pages as one switch. About is the
// pack's record in System > Versions and updates.

import { Segmented } from "@/components/ui/Segmented";

export function PackHostBar({ pack, current }: { pack: { id: string; label: string; version: string | null; pages: { id: string; label: string; href: string }[] }; current: string }) {
  return (
    <nav className="pk-host" aria-label={`${pack.label} pages`}>
      <code className="pk-host-id">
        {pack.id}
        {pack.version ? ` ${pack.version}` : ""}
      </code>
      <Segmented label={`${pack.label}: About and pages`} value={current} options={[{ id: "about", label: "About", href: `/system?tab=versions&pack=${encodeURIComponent(pack.id)}` }, ...pack.pages.map((p) => ({ id: p.id, label: p.label, href: p.href }))]} />
    </nav>
  );
}
