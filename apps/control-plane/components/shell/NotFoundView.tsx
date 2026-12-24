"use client";

// What the page for an unknown address (app/not-found.tsx) shows. The menu stands beside it, so it brings one link and no second menu.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { EmptyState, TextLink } from "@dodd/ui";
import { PageTitle } from "@/components/shell/TopBar";
import { NOT_FOUND_TITLES } from "@/lib/page-titles";
import { idOf } from "@/lib/pages/words";

const LONGEST = 60;

export function NotFoundView() {
  const address = [...idOf(usePathname() ?? "")];
  const shown = address.length > LONGEST ? `${address.slice(0, LONGEST - 1).join("")}…` : address.join("");
  return (
    <>
      <PageTitle title={NOT_FOUND_TITLES.page} />
      <div className="dodd-page">
        <EmptyState text={`There is no page at “${shown}”: it may have moved, or the address has a typing error.`} action={<TextLink as={Link} href="/" label="Go to Overview" />} />
      </div>
    </>
  );
}
