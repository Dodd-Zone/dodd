// Dodd status (/status, frame 0178; phone 0179): this install itself, System's
// second tab (components/system/DoddStatus.tsx): one Versions table for the core
// and every pack with its Turn off / Turn on (Q96), the migrations waiting, what
// waits for a release, and the Updates with Update now. Was the Library Health
// page's Install tab; /library/health?tab=install redirects here.

import { PageHeading } from "@/components/ui/PageFrame";
import { settle } from "@/components/library/health-sections";
import { DoddStatus, statusLine } from "@/components/system/DoddStatus";
import { ShortcutsSwitch } from "@/components/system/ShortcutsSwitch";
import { getInstallStatus } from "@/lib/data/install";
import { packStates } from "@/lib/pack-state";
import { ROOT, WORKSPACE_ROOT } from "@/lib/config";
import { pageMeta } from "@/lib/page-titles";

function readPackStates(): { rows: ReturnType<typeof packStates>; error?: string } {
  try {
    return { rows: packStates(ROOT, WORKSPACE_ROOT) };
  } catch (e) {
    return { rows: [], error: (e as Error).message };
  }
}

export const dynamic = "force-dynamic";

export default async function StatusPage() {
  const install = await settle("Install check", getInstallStatus);
  const packs = readPackStates();
  const status = "ok" in install ? install.ok : undefined;
  return (
    <div className="sys">
      <PageHeading title="System" sub={statusLine(status, packs.rows)} />
      <div className="sys-body">
        <div className="pulse-page ds-page">
          <DoddStatus status={status} error={"error" in install ? install.error : undefined} packs={packs.rows} packsError={packs.error} />
          <div className="ds">
            <ShortcutsSwitch />
          </div>
        </div>
      </div>
    </div>
  );
}

export const metadata = pageMeta("/status");
