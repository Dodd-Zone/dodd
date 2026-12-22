// The example of the page kit (components/page). A route only in a build with DODD_EXAMPLE_PAGES=1, which the browser suite makes
// (e2e/run.mjs, next.config.mjs); no release has it. Shows made-up records, never the workspace's.

import { cookies } from "next/headers";
import { PageHeading } from "@/components/ui/PageFrame";
import { loadExamplePage } from "./example-data";
import { ExampleList } from "./ExampleList";

export const dynamic = "force-dynamic";
export const metadata = { title: "Page kit" };

export default async function PageKitExample() {
  const state = (await cookies()).get("dodd-example")?.value ?? "ready";
  return (
    <>
      <PageHeading title="Page kit" sub="An example with made-up tasks" />
      <ExampleList view={await loadExamplePage(state)} state={state} />
    </>
  );
}
