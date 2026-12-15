// The dashboard's 404, inside the shell. Next's built-in page sets its own
// inline black text, which is unreadable on the dark canvas (1.04:1, axe
// color-contrast); this one uses the theme, the page heading and the state
// kit's empty block, and links back to Today and to each destination.

import Link from "next/link";
import { PageHeading } from "@/components/ui/PageFrame";
import { EmptyBlock } from "@/components/ui/StateBlocks";
import type { Metadata } from "next";
import { NOT_FOUND_TITLES } from "@/lib/page-titles";

const PLACES: { href: string; label: string }[] = [
  { href: "/", label: "Today" },
  { href: "/tasks", label: "Work" },
  { href: "/review", label: "Review" },
  { href: "/library", label: "Knowledge" },
  { href: "/sessions", label: "Activity" },
  { href: "/system", label: "System" },
];

export default function NotFound() {
  return (
    <div className="jv-page not-found">
      <PageHeading title="Page not found" sub="Nothing lives at this address." />
      <EmptyBlock
        title="This address does not match a page"
        actions={
          <Link href="/" className="c-btn c-btn--open">
            <span>Go to Today</span>
          </Link>
        }
      >
        The page may have moved or never existed. Check the address, or open one of the places below.
      </EmptyBlock>
      <nav aria-label="Places" className="nf-places">
        {PLACES.map((p) => (
          <Link key={p.href} href={p.href} className="c-btn c-btn--secondary">
            <span>{p.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

export const metadata: Metadata = { title: NOT_FOUND_TITLES.page };
