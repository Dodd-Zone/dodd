// A Needs-you flag on a mission: numbered with its rank on Today, with an icon
// and a word for its severity (never colour alone). Used by the map and the register.

import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { MissionFlag } from "@/lib/data/missions";

const FLAG: Record<MissionFlag["severity"], { icon: IconName; word: string }> = {
  critical: { icon: "error", word: "Critical" },
  attention: { icon: "warning", word: "Attention" },
  notice: { icon: "info", word: "Notice" },
};

export function Flag({ f }: { f: MissionFlag }) {
  const s = FLAG[f.severity];
  return (
    <Link href={f.href} className="flag" data-severity={f.severity} aria-label={`Needs you ${f.rank}: ${s.word}, ${f.title}`} title={f.title}>
      <Icon name={s.icon} size={14} />
      {f.rank}
    </Link>
  );
}
