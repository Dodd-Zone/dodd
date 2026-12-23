"use client";

// The dashboard's error boundary, inside the shell: a page that throws while
// it renders shows this instead of Next's default page (which sets its own
// inline black text, unreadable on the dark canvas). The rail and phone tabs
// stay, so the owner can leave. The error's message is not shown (a server
// error's text can carry paths); the digest ties the screen to the server log.
// A layout that throws is caught by global-error.tsx instead.

import Link from "next/link";
import { useEffect } from "react";
import { FocusFrame, RetryRouteButton } from "@/components/shell/ErrorFrame";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { ERROR_TITLES, SITE_TITLE } from "@/lib/page-titles";
import { recordError } from "@/lib/page-errors";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // React hands an error caught here to nobody else, and a report's technical details should name it.
  useEffect(() => recordError(error), [error]);
  return (
    <div className="st-page">
      <title>{`${ERROR_TITLES.page} · ${SITE_TITLE}`}</title>
      <FocusFrame>
        <ErrorBlock
          label="Page error"
          titleAs="h1"
          title="This page could not be shown"
          actions={
            <>
              <RetryRouteButton reset={reset} />
              <Link href="/" className="c-btn c-btn--secondary">Go to Overview</Link>
            </>
          }
        >
          <p>Something failed while the page was being prepared. Nothing you saved was changed. Try again, or go back to Overview.</p>
          {error.digest ? <p className="st-digest">Error reference: <code>{error.digest}</code></p> : null}
        </ErrorBlock>
      </FocusFrame>
    </div>
  );
}
