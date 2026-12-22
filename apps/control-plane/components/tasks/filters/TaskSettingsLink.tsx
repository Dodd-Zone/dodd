"use client";

import Link from "next/link";
import { Icon } from "@/components/ui/Icon";

export function TaskSettingsLink() {
  return (
    <Link href="/tasks/settings" className="tk-settings-link" title="Projects, statuses, priorities and the trash">
      <Icon name="tool" size={14} />
      <span className="tk-settings-text">Task settings</span>
    </Link>
  );
}
