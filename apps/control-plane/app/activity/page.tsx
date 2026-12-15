// Activity > Feed (/activity, frame 0174): what changed, newest first (Q90). It was a
// System tab (/system?tab=activity) in v0.50-v0.52; that address now
// redirects here, with its ?days= and ?area=.

import { ActivityFeed } from "@/components/system/ActivityFeed";
import { pageMeta } from "@/lib/page-titles";

export const dynamic = "force-dynamic";

export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ days?: string; area?: string; q?: string; limit?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="sys">
      <div className="sys-body">
        <ActivityFeed days={sp.days} area={sp.area} q={sp.q} limit={sp.limit} />
      </div>
    </div>
  );
}

export const metadata = pageMeta("/activity");
