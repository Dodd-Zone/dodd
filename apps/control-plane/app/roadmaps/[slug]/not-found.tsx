"use client";

// A roadmap address with no roadmap behind it: HTTP 404 (the page calls notFound()), with the name that was asked for and a way back.

import Link from "next/link";
import { useParams } from "next/navigation";
import { EmptyState, TextLink } from "@dodd/ui";
import { PageTitle } from "@/components/shell/TopBar";
import { idOf } from "@/lib/pages/words";

export default function RoadmapNotFound() {
  const slug = idOf(String(useParams().slug ?? ""));
  return (
    <>
      <PageTitle title="Roadmap not found" trail={[{ href: "/roadmaps", label: "Roadmaps" }]} />
      <div className="dodd-page dodd-roadmap">
        <EmptyState text={`No roadmap called “${slug}”. It may have been renamed or deleted.`} action={<TextLink as={Link} href="/roadmaps" label="All roadmaps" />} />
      </div>
    </>
  );
}
