"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { EmptyState, TextLink } from "@dodd/ui";
import { PageTitle } from "@/components/shell/TopBar";
import { idOf } from "@/lib/pages/words";

const whole = (part: unknown) => idOf(String(part ?? ""));
const short = (part: unknown) => whole(part).slice(0, 40);

/** No pack here has the page of the address. */
export default function NoPackPage() {
  const { pack, page } = useParams() ?? {};
  return (
    <>
      <PageTitle title="Pack page not found" trail={[{ href: "/system?tab=versions", label: "Versions and updates" }]} />
      <div className="dodd-page">
        <EmptyState
          text={`There is no page “${short(page)}” in a pack “${short(pack)}”. Either may have been renamed or removed.`}
          action={<TextLink as={Link} href={`/system?tab=versions&pack=${encodeURIComponent(whole(pack))}`} label="Look in Versions and updates" />}
        />
      </div>
    </>
  );
}
