import "server-only";

// The repositories outside Dodd-Zone that the owner trusts (dodd.packs.trust.json), for System > Packs: which
// pack each one is for, since when, and whether that pack is installed here. `dodd packs status` and doctor show
// the same view. Read only: `dodd packs trust` and `dodd packs untrust` write the file.

import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { packStates } from "@/lib/pack-state";
import { trustView, type TrustView } from "../../../../ops/scripts/lib/pack-trust.mjs";

export function packTrust(): TrustView {
  return trustView(WORKSPACE_ROOT, packStates(ROOT, WORKSPACE_ROOT));
}
