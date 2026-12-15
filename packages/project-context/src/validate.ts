// Read-only CLI used by doctor and the maintenance review; no knowledge bodies or private values printed.
//   --ws <workspace>            counts (doctor)
//   --ws <workspace> --detail   counts plus per-project metadata and the listed sources' status
import { createProjectContextService, ProjectContextError } from "./index.ts";

const flag = process.argv.indexOf("--ws");
const workspaceRoot = flag >= 0 ? process.argv[flag + 1] : undefined;
if (!workspaceRoot) {
  console.error("Pass --ws <workspace> to validate optional project context.");
  process.exitCode = 2;
} else {
  try {
    const service = createProjectContextService({ workspaceRoot });
    const counts = service.validate();
    console.log(JSON.stringify(process.argv.includes("--detail") ? { ...counts, detail: service.review() } : counts));
  } catch (error) {
    console.error(error instanceof ProjectContextError ? `${error.code}: ${error.message}` : "Project context could not be validated.");
    process.exitCode = 1;
  }
}
