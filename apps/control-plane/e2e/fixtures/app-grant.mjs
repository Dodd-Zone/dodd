// The owner has granted the approved app of ATLAS one thing: to read tasks. For the test workspace (S07 app-access-revoke), after approveApp().
// The grant is written by the app's own code, which needs tsx: node --import tsx e2e/fixtures/app-grant.mjs <workspace>
import { approvedApp, grantView } from "@dodd/project-context/project-views";

const ws = process.argv[2];
const app = approvedApp(ws, "ATLAS");
if (app.status !== "ok") throw new Error(`the app of ATLAS is ${app.status}`);
grantView(ws, "ATLAS", { actions: ["task.get"], saves: [], feeds: [], triggers: [], artifact: app.artifact, ifRevision: null });
