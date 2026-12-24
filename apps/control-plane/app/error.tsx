"use client";

// The dashboard's error boundary, inside the frame: a page that throws while it renders shows this instead of Next's default page (which sets
// its own inline black text, unreadable on the dark canvas). The menu and the phone's tabs stay, so the owner can leave.
// A layout that throws is caught by global-error.tsx instead.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { LinkButton } from "@dodd/ui";
import { ErrorScreen, retryRoute } from "@/components/shell/ErrorFrame";
import { PageTitle } from "@/components/shell/TopBar";
import { recordError } from "@/lib/page-errors";
import { ERROR_TITLES } from "@/lib/page-titles";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter();
  const onOverview = usePathname() === "/";
  const [retrying, start] = useTransition();
  // React hands an error caught here to nobody else, and a report's technical details should name it.
  useEffect(() => recordError(error), [error]);
  return (
    <>
      <PageTitle title={ERROR_TITLES.page} />
      <ErrorScreen
        error={error}
        title={ERROR_TITLES.page}
        advice="If that does not help, copy the details below and add them to a Feedback report."
        // A link to the page that failed would do nothing.
        way={onOverview ? undefined : <LinkButton as={Link} href="/" label="Go to Overview" />}
        retrying={retrying}
        onRetry={() => retryRoute(router, reset, start)}
      />
    </>
  );
}
