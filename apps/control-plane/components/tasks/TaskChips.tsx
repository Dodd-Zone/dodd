// Chips an installed package adds to a task (lib/data/task-chips.ts): a word,
// with an icon, never colour alone; the full text is the tooltip.

import type { DashboardTaskChip } from "@dodd/core-lib/dashboard-table";
import { Chip } from "@/components/primitives/section";

export function TaskChips({ chips }: { chips?: DashboardTaskChip[] }) {
  if (!chips?.length) return null;
  return (
    <span className="tk-pack-chips">
      {chips.map((chip, i) => (
        <Chip key={i} tone={chip.tone} icon={chip.icon} title={chip.title ?? chip.label}>{chip.label}</Chip>
      ))}
    </span>
  );
}
