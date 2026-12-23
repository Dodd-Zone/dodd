// The dashboard's 404, inside the shell. Next's built-in page sets its own
// inline black text, which is unreadable on the dark canvas (1.04:1, axe
// color-contrast); this one uses the theme and links to the destinations the
// rail shows, from the same list (lib/nav.ts).

import type { Metadata } from "next";
import { NotFoundView } from "@/components/shell/NotFoundView";
import { resolveNav } from "@/lib/nav";
import { NOT_FOUND_TITLES } from "@/lib/page-titles";
import { getWorkspaceSettings } from "@/lib/workspace-settings";

export default function NotFound() {
  return <NotFoundView places={resolveNav(getWorkspaceSettings().navPages).destinations} />;
}

export const metadata: Metadata = { title: NOT_FOUND_TITLES.page };
