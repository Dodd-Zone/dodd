// /pulse moved to System. The old address keeps working, with its query (?job=<name> opens that job), because links to it live in
// Slack messages, notes and bookmarks.

import { redirect } from "next/navigation";
import { renamedQuery } from "@/lib/old-addresses";

export const dynamic = "force-dynamic";

export default async function PulseRedirect({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (k !== "tab" && typeof v === "string") q.set(k, v);
  const query = renamedQuery("/system", q) ?? q.toString();
  redirect(query ? `/system?${query}` : "/system");
}
