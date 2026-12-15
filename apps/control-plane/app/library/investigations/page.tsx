// /library/investigations moved under Missions (/missions/investigations) in
// v0.50. Kept as a redirect so old links and bookmarks, with every query
// parameter (?slug= and anything else saved with them), keep working.
import { redirect } from "next/navigation";
import { legacyInvestigationsTarget } from "@/lib/investigation-routes";

export default async function LibraryInvestigationsRedirect({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  redirect(legacyInvestigationsTarget(await searchParams));
}
