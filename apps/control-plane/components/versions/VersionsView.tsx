// System > Versions and updates (/system?tab=versions): what was Dodd status (/status) and Packs (/packs), which lead here
// (lib/redirects.mjs). What the address holds (the open ?pack=) is the list's.

import { RecordTitle } from "@/components/shell/RecordTitle";
import { PageHeading } from "@/components/ui/PageFrame";
import { loadVersionsPage } from "@/lib/pages/versions";
import { ReleasesChecked } from "./ReleasesChecked";
import { VersionsList } from "./VersionsList";

export function VersionsView() {
  const view = loadVersionsPage();
  return (
    <>
      <RecordTitle />
      <PageHeading title="System" sub={<ReleasesChecked view={view} />} />
      <VersionsList view={view} />
    </>
  );
}
