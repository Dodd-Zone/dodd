// The example of a list with records (components/page/RecordPanel.tsx). A route only with DODD_EXAMPLE_PAGES=1, as app/page-kit.

import { PageHeading } from "@/components/ui/PageFrame";
import { loadExampleRecords } from "./example-record";
import { ExampleRecords } from "./ExampleRecords";

export const dynamic = "force-dynamic";
export const metadata = { title: "Page kit · Records" };

export default function PageKitRecords() {
  return (
    <>
      <PageHeading title="Records" sub="An example with made-up tasks" />
      <ExampleRecords view={loadExampleRecords()} />
    </>
  );
}
