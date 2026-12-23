import { PageHeading } from "@/components/ui/PageFrame";
import { ExampleOver } from "../ExampleRecords";

export const dynamic = "force-dynamic";
export const metadata = { title: "Page kit · A record over a page" };

export default function PageKitRecordOver() {
  return (
    <>
      <PageHeading title="A page that is no list" sub="An example with made-up tasks" />
      <ExampleOver />
    </>
  );
}
