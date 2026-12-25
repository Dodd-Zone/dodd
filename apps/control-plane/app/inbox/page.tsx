// Inbox (/inbox): the captured notes. What the address holds (?q=, ?status=, the open ?note=) is the list's.
// /library?view=inbox leads here (app/library/page.tsx).

import { InboxList } from "@/components/inbox/InboxList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageTitle } from "@/components/shell/TopBar";
import { pageMeta } from "@/lib/page-titles";
import { loadInboxPage } from "@/lib/pages/inbox";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/inbox");

export default function InboxPage() {
  return (
    <>
      <RecordTitle />
      <PageTitle title="Inbox" />
      <InboxList view={loadInboxPage()} />
    </>
  );
}
