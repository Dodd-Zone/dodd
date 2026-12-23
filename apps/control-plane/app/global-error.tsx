"use client";

// The last-resort boundary: it replaces the root layout, so the shell is gone
// and this page brings its own <html>. It runs only when the layout itself
// throws (the shell's signals, settings or navigation), where error.tsx cannot
// help. Plain navigation is used rather than the router, which may be what broke:
// Try again reloads the page, because reset() would re-render the same failed
// server response.

import "./globals.css";
import { FocusFrame } from "@/components/shell/ErrorFrame";
import { Button } from "@/components/ui/Button";
import { ErrorBlock } from "@/components/ui/StateBlocks";
import { ERROR_TITLES, SITE_TITLE } from "@/lib/page-titles";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en">
      <head>
        <title>{`${ERROR_TITLES.frame} · ${SITE_TITLE}`}</title>
      </head>
      <body>
        <main className="st-page">
          <FocusFrame>
            <ErrorBlock
              label="Page error"
              titleAs="h1"
              title="The dashboard could not start this page"
              actions={
                <>
                  <Button variant="open" icon="refresh" onClick={() => window.location.reload()}>Try again</Button>
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a href="/" className="c-btn c-btn--secondary">Reload from Overview</a>
                </>
              }
            >
              <p>The page frame failed before any content was shown. Nothing you saved was changed.</p>
              {error.digest ? <p className="st-digest">Error reference: <code>{error.digest}</code></p> : null}
            </ErrorBlock>
          </FocusFrame>
        </main>
      </body>
    </html>
  );
}
