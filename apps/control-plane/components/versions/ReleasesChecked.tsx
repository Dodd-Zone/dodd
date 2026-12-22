"use client";

import { Time } from "@dodd/ui";
import { useLastView } from "@/components/page/use-last-view";
import type { Loading } from "@/components/page/use-page-view";
import { useWorkspaceZone } from "@/components/shell/WorkspaceClock";
import type { VersionsPage } from "@/lib/pages/versions";

/** "Releases checked 2h ago", for the line beside the page's title. */
export function ReleasesChecked({ view }: { view: Loading<VersionsPage> }) {
  const timeZone = useWorkspaceZone() ?? "UTC";
  const last = useLastView<VersionsPage>(view, { rows: [], about: {}, core: [], install: null, packsRead: false, checkedAt: null, checkUnread: false });
  if (!last?.install) return "\u00a0";
  if (last.checkUnread) return "The last release check could not be read";
  return last.checkedAt ? <>Releases checked <Time value={last.checkedAt} now={last.asOf} timeZone={timeZone} format="ago" exact={false} /></> : "Releases not checked yet";
}
