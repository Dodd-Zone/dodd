// What the side panel says about the core itself.

import type { Detail } from "@/lib/version-history";
import { Command, Facts } from "./Details";

export function CoreAbout({ facts, newest, waiting }: { facts: Detail[]; newest: string | null; waiting: boolean }) {
  return (
    <div className="dodd-versions-core">
      <p>The core is Dodd itself: the dashboard, the jobs and the tools for agents. Packs add to it.</p>
      <Facts rows={[...facts.slice(0, 1), { label: "Newest release", value: newest ?? "Not known" }, ...facts.slice(1)]} />
      {waiting ? (
        <section>
          <h3>Update from the command line</h3>
          <p>Update now does the same. In a plain terminal, in the folder of the core:</p>
          <Command text="node ops/scripts/upgrade.mjs" label="the update command" />
        </section>
      ) : null}
      <section>
        <h3>Full check</h3>
        <p>It looks at much more than this page. In the folder of the core:</p>
        <Command text="node ops/scripts/doctor.mjs --ws <workspace>" label="the full check" />
      </section>
    </div>
  );
}
