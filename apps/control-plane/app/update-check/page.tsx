// The page an update asks for before it calls itself done (ops/scripts/lib/page-check.mjs). It is drawn inside the root layout like every
// page and reads nothing itself, so no content file, pack or large workspace decides whether it shows. Keep it that way.

import { pageMeta } from "@/lib/page-titles";

export const metadata = pageMeta("/update-check");

export default function UpdateCheck() {
  return <p data-update-check="ok">Dodd shows its pages.</p>;
}
