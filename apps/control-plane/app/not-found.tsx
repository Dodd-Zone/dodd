// The dashboard's 404, inside the frame. Next's built-in page sets its own inline black text, which is unreadable on the dark canvas.

import type { Metadata } from "next";
import { NotFoundView } from "@/components/shell/NotFoundView";
import { NOT_FOUND_TITLES } from "@/lib/page-titles";

export default function NotFound() {
  return <NotFoundView />;
}

export const metadata: Metadata = { title: NOT_FOUND_TITLES.page };
