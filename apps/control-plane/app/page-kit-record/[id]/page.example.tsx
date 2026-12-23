import { idOf } from "@/lib/pages/record-view";
import { loadExampleRecord } from "../example-record";
import { ExampleRecordPage } from "../ExampleRecords";

export const dynamic = "force-dynamic";
export const metadata = { title: "Page kit · Record" };

export default async function PageKitRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const id = idOf((await params).id);
  return <ExampleRecordPage id={id} view={loadExampleRecord(id)} />;
}
