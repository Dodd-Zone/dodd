"use client";

// The project switcher in a project page's heading (frame 0118): jumps to the same tab of another
// project. A plain select, so it works with the keyboard and a screen reader.

import { useRouter } from "next/navigation";

export function ProjectSwitch({ current, projects }: { current: string; projects: { key: string; label: string }[] }) {
  const router = useRouter();
  return (
    <select className="mr-project pj-switch" aria-label="Switch project" value={current} onChange={(e) => router.push(`/projects/${e.target.value}`)}>
      {projects.map((p) => (<option key={p.key} value={p.key}>{p.label}</option>))}
    </select>
  );
}
