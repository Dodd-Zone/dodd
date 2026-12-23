import "server-only";

// The repositories outside Dodd-Zone that the owner trusts (dodd.packs.trust.json), for System > Packs: which
// pack each one is for, since when, and what each copy installed here says about where it is from. trustView
// decides that for `dodd packs status` and doctor too. Read only: `dodd packs trust` and `dodd packs untrust`
// write the file.

import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { listPackCommands } from "@dodd/core-lib/pack-commands";
import { trustView, type TrustView } from "../../../../ops/scripts/lib/pack-trust.mjs";

export function packTrust(): TrustView {
  // Doctor's list. packStates names an id once and leaves out a pack without a contract manifest; here every folder counts.
  return trustView(WORKSPACE_ROOT, listPackCommands({ workspaceRoot: WORKSPACE_ROOT, coreRoot: ROOT }).packs);
}
