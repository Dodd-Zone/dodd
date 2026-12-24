"use client";

// The last-resort boundary: it replaces the root layout, so the frame is gone and this page brings its own <html>. It runs only when the layout
// itself throws (the menu, the top bar, what they read), where error.tsx cannot help. A plain link and a whole reload instead of the router,
// which may be what broke. The app's stylesheet may be what is missing, so the few rules that the page can't do without are in it.

import "./globals.css";
import { useState } from "react";
import { LinkButton } from "@dodd/ui";
import { ErrorScreen } from "@/components/shell/ErrorFrame";
import { ERROR_TITLES, SITE_TITLE } from "@/lib/page-titles";

/** `:where` weighs nothing: where the app's stylesheet is there, it wins. Without it the browser's own dark colours are used. */
const PLAIN = `
.dodd-error-whole { box-sizing: border-box; height: 100%; overflow: auto; padding: 48px 16px; }
.dodd-error-whole > div { max-width: 720px; margin-inline: auto; }
.dodd-error-whole h1 { margin-block: 0 24px; font-size: 24px; }
:where(body) { font-family: system-ui, sans-serif; }
:where(.dodd-error-whole [data-part='action']) { display: flex; align-items: center; gap: 12px; margin-block: 12px; }
:where(.dodd-error-whole :is(button, summary)) { min-height: 32px; }
:where(.dodd-button:not([data-state='busy']) [data-part='busy']) { visibility: hidden; }
`;

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const [retrying, setRetrying] = useState(false);
  return (
    <html lang="en" style={{ colorScheme: "dark" }}>
      <head>
        <title>{`${ERROR_TITLES.frame} · ${SITE_TITLE}`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{PLAIN}</style>
      </head>
      <body>
        <main className="dodd-error-whole">
          <div>
            <h1>Dōdd</h1>
            <ErrorScreen
              error={error}
              title={ERROR_TITLES.frame}
              advice="If that does not help, restart Dodd on its computer, and keep the details below to hand on."
              way={<LinkButton href="/" label="Go to Overview" />}
              retrying={retrying}
              onRetry={() => {
                setRetrying(true);
                window.location.reload();
              }}
            />
          </div>
        </main>
      </body>
    </html>
  );
}
