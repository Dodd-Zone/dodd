// Inbox (/inbox): the captured notes. What the address holds (?q=, ?status=, the open ?note=) is the list's.
// /library?view=inbox leads here (app/library/page.tsx).

import { InboxList } from "@/components/inbox/InboxList";
import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { pageMeta } from "@/lib/page-titles";
import { loadInboxPage } from "@/lib/pages/inbox";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/inbox");

export default function InboxPage() {
  return (
    <>
      <RecordTitle />
      <PageHeading title="Inbox" />
      <InboxList view={loadInboxPage()} />
    </>
  );
}
