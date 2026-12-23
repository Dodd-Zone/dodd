import { NextResponse } from "next/server";
import { readLogPart } from "@/lib/data/job-log";
import { getJobsService, oneJobDetail } from "@/lib/jobs";

// GET /api/jobs/[name]/log?run=<id>&from=<byte> -> JobLogPart, of any recorded run of that job (default: the latest).
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const query = new URL(req.url).searchParams;
  const from = query.get("from") ?? "0";
  if (!/^\d{1,15}$/.test(from)) return NextResponse.json({ error: "from must be a byte position" }, { status: 400 });
  const id = query.get("run");

  let run;
  try {
    const detail = oneJobDetail(name);
    if (!detail) return NextResponse.json({ error: `unknown job: ${name}` }, { status: 404 });
    run = id === null ? detail.recent[0] : /^\d{1,15}$/.test(id) ? getJobsService().store.getRun(Number(id)) : null;
  } catch {
    return NextResponse.json({ error: "The record of job runs can't be read." }, { status: 500 });
  }
  if (!run || run.jobName !== name) return NextResponse.json({ error: id === null ? `${name} has no run` : `no run ${id} of ${name}` }, { status: 404 });
  return NextResponse.json({ run: String(run.id), ...(await readLogPart(run.logPath, Number(from))) });
}
