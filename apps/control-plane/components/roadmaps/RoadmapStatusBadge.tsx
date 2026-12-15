// A roadmap's derived status as the kit status tag (R3: 3px radius, tint fill, no border,
// a glyph and a mono word), not a pill (v0.53 final review D9).

import { StatusTag, type TagTone } from "@/components/ui/StatusTag";

const STATUS_CFG: Record<string, { label: string; tone: TagTone }> = {
  active: { label: "Active", tone: "doing" },
  draft: { label: "Draft", tone: "todo" },
  complete: { label: "Complete", tone: "done" },
  "on-hold": { label: "On hold", tone: "waiting" },
  archived: { label: "Archived", tone: "off" },
};

export function RoadmapStatusBadge({ status }: { status: string }) {
  const norm = status.trim().toLowerCase();
  const cfg = STATUS_CFG[norm] ?? { label: norm ? norm.charAt(0).toUpperCase() + norm.slice(1) : "Unknown", tone: "todo" as TagTone };
  return (
    <StatusTag tone={cfg.tone} className="rm-status" title="Derived automatically: Draft (0 started), Active (in progress), Complete (all steps done)">
      {cfg.label}
    </StatusTag>
  );
}
