import { NextResponse } from "next/server";
import { readLogPart } from "@/lib/data/job-log";
import { jobRun, oneRun, recentRunsFor } from "@/lib/jobs";
import type { JobLogPart } from "@/lib/jobs-data-types";

// GET /api/jobs/[name]/log?run=<id>&from=<byte> -> JobLogPart, of any recorded run of that job (default: the latest). The history is what
// counts: the definition of the job can be broken or gone by now.
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const query = new URL(req.url).searchParams;
  const from = query.get("from") ?? "0";
  if (!/^\d{1,15}$/.test(from)) return NextResponse.json({ error: "from must be a byte position" }, { status: 400 });
  const id = query.get("run");

  let run;
  try {
    run = id === null ? recentRunsFor(name, 1)[0] : oneRun(name, id);
  } catch {
    return NextResponse.json({ error: "The record of job runs can't be read." }, { status: 500 });
  }
  if (!run) return NextResponse.json({ error: id === null ? `${name} has no run.` : `There is no run ${id} of ${name}.` }, { status: 404 });
  const part: JobLogPart = { run: String(run.id), about: jobRun(run), path: run.logPath, ...(await readLogPart(run.logPath, Number(from))) };
  return NextResponse.json(part, { headers: { "Cache-Control": "no-store" } });
}
