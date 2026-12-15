import { ActionError } from "@dodd/core-lib/actions";
import { resolveWorkspace } from "@dodd/core-lib/workspace";
import { taskActionContext, taskGetAction } from "./actions.ts";

const [id, option, revision, ...rest] = process.argv.slice(2);
if (!process.env.DODD_HOME || !id || id.startsWith("-") || rest.length ||
    (option !== undefined && (option !== "--if-updated" || !revision))) {
  console.error("Usage: dodd task-get <id> [--if-updated <revision>] [--ws <workspace>]");
  process.exitCode = 2;
} else {
  const ctx = taskActionContext(resolveWorkspace(process.cwd()), { kind: "local-cli" });
  try {
    console.log(JSON.stringify(taskGetAction.invoke(ctx, { id, if_updated: revision })));
  } catch (e) {
    if (!(e instanceof ActionError)) throw e;
    console.error(JSON.stringify({ error: e.message, code: e.code }));
    process.exitCode = 1;
  }
}
