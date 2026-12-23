import { loadSource } from "@/app/projects/[key]/tabs/context/load";
import { recordRoute } from "@/lib/pages/record-view";

export const dynamic = "force-dynamic";

// GET /api/projects/:key/source?id=<source id>: one source of what agents are given of the project, for the panel of its Context tab, by
// the contract of lib/pages/record-view.ts. It holds only a source that this project may see.
export const GET = async (req: Request, { params }: { params: Promise<{ key: string }> }) => recordRoute(loadSource((await params).key))(req);
