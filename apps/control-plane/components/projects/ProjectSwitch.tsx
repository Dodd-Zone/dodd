"use client";

// The project switcher in a project page's heading (frame 0118): jumps to another project. The shared Select
// (keyboard and screen reader as a listbox), not the native <select> with the browser's grey list (DS21, design
// review S10).

import { useRouter } from "next/navigation";
import { Select } from "@/components/primitives/Select";

export function ProjectSwitch({ current, projects }: { current: string; projects: { key: string; label: string }[] }) {
  const router = useRouter();
  return (
    <Select
      className="mr-project pj-switch"
      aria-label="Switch project"
      value={current}
      onChange={(key) => key !== current && router.push(`/projects/${key}`)}
      options={projects.map((p) => ({ value: p.key, label: p.label }))}
    />
  );
}
