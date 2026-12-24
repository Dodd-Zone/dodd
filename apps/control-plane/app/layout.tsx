import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { Shell } from "@/components/shell/Shell";
import { phoneManifest } from "@/lib/phone-manifest";
import { getShellSignals } from "@/lib/data/server";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { loadContentModel } from "@/lib/content-model";
import { contentViewOf } from "@/lib/content-model-client";
import { resolveNav } from "@/lib/nav";
import { packNav } from "@/lib/data/packs";
import { isCollapsed, RAIL_COOKIE } from "@/lib/rail-cookie";
import { stagingInfo } from "@/lib/staging";
import { SITE_TITLE, TITLE_TEMPLATE } from "@/lib/page-titles";
import { projectNames, workspaceTimeZone } from "@/lib/data/tasks";
import { ProjectNames, WorkspaceClock } from "@/components/shell/WorkspaceClock";
import { zoneOffsetMinutes } from "@/lib/zone-time";

// Workspace settings, packs and staging state belong to the running workspace,
// including routes with a client-rendered page body. A build may be reused.
export const dynamic = "force-dynamic";

// Root layout = the persistent Dodd shell (top nav + bottom command bar),
// ported from apps/control-plane/export/port/{index.html,style.css}. The shell
// chrome (brand, page-container scaffold) is server-rendered; the interactive
// bits (active-page highlighting, command bar, Ctrl-K palette) live inside the
// client <Shell> wrapper. Page content renders into {children}.
const install = phoneManifest();

export const metadata: Metadata = {
  // Each page sets its own title (lib/page-titles.ts); the template adds the product name.
  title: { default: SITE_TITLE, template: TITLE_TEMPLATE },
  description: "Dodd control plane — local operations dashboard",
  // The name under the icon on an iPhone's home screen, and a window of its own there (lib/phone-manifest.ts).
  appleWebApp: { title: install.short_name },
};

// viewport-fit=cover: without it env(safe-area-inset-*) is always 0, so the
// phone tab bar and sheets cannot clear a notch or the home indicator.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: install.theme_color,
};

// The layout reads the shell's status-strip counts on the server and hands
// <Shell> the promise: the frame and the page are sent without waiting for
// them. Previously the shell fetched them itself from four API routes on every
// page, duplicating what the page body was already fetching and producing
// counts that disagreed with the body's. Reading them here, through the same
// memoised sources the pages use, makes agreement structural rather than
// coincidental.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // null: the read failed as a whole. It must not take the frame down.
  const signals = getShellSignals().catch(() => null);
  const settings = getWorkspaceSettings();
  const content = loadContentModel();
  const nav = resolveNav(settings.navPages);
  const staging = stagingInfo();
  const collapsed = isCollapsed((await cookies()).get(RAIL_COOKIE)?.value);
  return (
    <html lang="en">
      <head>
        {/* use-credentials: otherwise the manifest is asked for without cookies, and a sign-in refuses it. */}
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
      </head>
      <body data-staging={staging ? "true" : undefined}>
        {staging ? (
          <div className="staging-badge" role="status" title={`A copy of ${staging.from || "the workspace"}${staging.refreshedAt ? `, made ${staging.refreshedAt.slice(0, 16).replace("T", " ")} UTC` : ""}. Changes here are thrown away at the next staging.mjs refresh; issues and memory moves are refused.`}>
            STAGING
          </div>
        ) : null}
        <WorkspaceClock timeZone={workspaceTimeZone()} offsetMinutes={zoneOffsetMinutes(new Date(), workspaceTimeZone())}>
          <ProjectNames names={projectNames()}>
          <Shell
            signals={signals}
            acronyms={settings.acronyms}
            contentView={contentViewOf(content.model)}
            contentError={content.error}
            nav={nav.destinations}
            navError={nav.problem}
            packs={packNav()}
            owner={{ name: settings.identity.name, initials: settings.identity.initials, instance: settings.instance }}
            collapsed={collapsed}
          >
            {children}
          </Shell>
          </ProjectNames>
        </WorkspaceClock>
      </body>
    </html>
  );
}
