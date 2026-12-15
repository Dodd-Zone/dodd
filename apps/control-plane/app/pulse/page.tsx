// /pulse moved to System: /system?tab=jobs. The old URL keeps working, with its
// query (?job=<name> opens that job), because links to it live in Slack
// messages, notes and bookmarks.

import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function PulseRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams({ tab: "jobs" });
  for (const [k, v] of Object.entries(sp)) if (k !== "tab" && typeof v === "string") q.set(k, v);
  redirect(`/system?${q}`);
}
