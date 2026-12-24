"use client";

import { usePathname } from "next/navigation";
import { documentTitle } from "@/lib/page-titles";

// Shown the moment a page is opened, while its server component reads and
// prepares the data (Overview's numbers, the Inbound feed, the Library index).
// Route segments that stream use this as their Suspense fallback. The shape is the design's
// loading state: a title, then rows of the route's height, so nothing jumps
// when the data arrives.

export default function Loading() {
  const message = `Loading ${documentTitle(usePathname())}…`;
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <div className="page-loading-bar" aria-hidden="true" />
      <div className="page-loading-head">
        <span className="page-loading-dot" aria-hidden="true" />
        <span>{message}</span>
      </div>
      <div className="a-skel-rows" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="a-skel-row">
            <span className="a-skel" style={{ width: "60%" }} />
            <span className="a-skel" style={{ width: "40%" }} />
          </div>
        ))}
      </div>
    </div>
  );
}
