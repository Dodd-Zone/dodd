// /investigations was the workbench's first home; it now lives under Missions
// (/missions/investigations). Kept as a redirect, in one hop, so old links and
// bookmarks keep working with every query parameter.
import { redirect } from "next/navigation";
import { legacyInvestigationsTarget } from "@/lib/investigation-routes";

export default async function InvestigationsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(legacyInvestigationsTarget(await searchParams));
}
