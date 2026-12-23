// Task settings (/tasks/settings): the statuses, the priorities, the default project and the trash (lib/pages/task-settings.ts).

import { TaskSettings } from "@/components/tasks/settings/TaskSettings";
import { PageHeading } from "@/components/ui/PageFrame";
import { pageMeta } from "@/lib/page-titles";
import { loadTaskSettingsPage } from "@/lib/pages/task-settings";

export const dynamic = "force-dynamic";
export const metadata = pageMeta("/tasks/settings");

export default function TaskSettingsPage() {
  return (
    <>
      <PageHeading title="Task settings" trail={[{ href: "/tasks", label: "Tasks" }]} />
      <div className="dodd-page"><TaskSettings view={loadTaskSettingsPage()} /></div>
    </>
  );
}
