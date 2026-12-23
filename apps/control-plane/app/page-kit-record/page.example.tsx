// The example of a list with records (components/page/RecordPanel.tsx). A route only with DODD_EXAMPLE_PAGES=1, as app/page-kit.

import { PageHeading } from "@/components/ui/PageFrame";
import { loadExampleRecords } from "./example-record";
import { ExampleRecords } from "./ExampleRecords";

export const dynamic = "force-dynamic";
export const metadata = { title: "Page kit · Records" };

/** Grows with every reading: a test sees by it that the page on the screen is a newer one, before its rows are there. */
let reading = 0;

export default function PageKitRecords() {
  return (
    <>
      <PageHeading title="Records" sub="An example with made-up tasks" />
      <span hidden data-reading={++reading} />
      <ExampleRecords view={loadExampleRecords()} />
    </>
  );
}
