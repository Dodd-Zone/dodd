// What a project's own page says about the script that makes it. Plain functions, no React.
// Pinned by scripts/page-renewal.selftest.ts.

import type { PageRenewal } from "@dodd/project-context/page-renew";
import { PROBLEM_WORD } from "@/lib/activation-view";

/** The first is a number of minutes in machine.yaml. */
export const EVERY: { value: "minutes" | "refresh" | "never"; label: string }[] = [{ value: "minutes", label: "Every … minutes" }, { value: "refresh", label: "Only on refresh" }, { value: "never", label: "Never" }];

/** Whether Refresh can do anything. */
export const mayRenew = ({ approval, every }: PageRenewal) => approval === "ok" && every !== "never";

/** Why the script doesn't run, and where that is decided; null: it may run. */
export function heldBack({ approval, problemCode, group }: PageRenewal): { words: string; wrong: boolean; href: string } | null {
  if (approval === "ok") return null;
  const item = `/review?item=${encodeURIComponent(`activation:${group}`)}`;
  switch (approval) {
    case "paused": return { words: "The script of this page doesn't run: nothing is approved on this computer, or the record of it is damaged. Approve the skills, checks and apps in Review first.", wrong: false, href: "/review?kind=activation" };
    case "new": return { words: "The script of this page waits for your approval. Until then the page isn't renewed.", wrong: false, href: item };
    case "changed": return { words: "The script of this page was changed. It doesn't run until you approve it again.", wrong: false, href: item };
    default: return { words: `The script of this page can't run: ${PROBLEM_WORD[problemCode ?? ""] ?? "it can't be read"}.`, wrong: true, href: item };
  }
}
