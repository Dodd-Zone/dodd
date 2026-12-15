"use client";

// An older link names a lesson in the fragment (/library/lessons?tab=pending#<id>, which redirects here with
// the fragment kept by the browser). The server never sees a fragment, so this turns it into ?lesson=<id>
// once, replacing the address: the page then shows the change the link named, not the first one.

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function LessonHash({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = window.location.hash.slice(1);
    if (/^[a-z0-9][a-z0-9-]*$/.test(id)) router.replace(`/review/lessons?${new URLSearchParams({ lesson: id })}`);
  }, [active, router]);
  return null;
}
