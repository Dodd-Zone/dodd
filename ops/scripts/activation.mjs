#!/usr/bin/env node
// Protected activation from the command line (docs/activation.md). Nothing here approves:
// approving is the owner's click on the dashboard (/review/activation).
//
//   status                          the state, what waits, and the delivered copies (repairs copies first)
//   pending [--json]                every group waiting for approval
//   approve [group] [--print]       open the Review page; writes nothing (--print, or
//                                   DODD_NO_BROWSER=1: only print the link)
//   request-restore <group> <rev>   ask for an earlier approved revision; the owner approves it
//   forget-check <group>            drop the observed command list of a check whose project is gone
//   gc                              remove objects no kept revision names, and leftovers
//
// The workspace is --ws, else DODD_HOME, else the nearest one above the current folder.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PAUSED_LINE, collectGarbage, ensureMaterialized, forgetCheck, pendingGroups, readActivation, requestRestore } from "../../packages/activation/src/index.mjs";
import { findWorkspace } from "../../packages/lessons/src/store.mjs";
import { aliasLegacyEnv } from "../../packages/lessons/src/names.mjs";

aliasLegacyEnv();
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name) => argv.includes(name);
const valueOf = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.slice(1).filter((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--ws");
const fail = (msg, code = 1) => {
  console.error(msg);
  process.exit(code);
};
const ws = valueOf("--ws") ? path.resolve(valueOf("--ws")) : findWorkspace(process.cwd());
if (!ws) fail("No Dodd workspace found: pass --ws <folder>, set DODD_HOME, or run inside one.", 2);

const page = (group) => `/review/activation${group ? `?group=${encodeURIComponent(group)}` : ""}`;

const commands = {
  status() {
    const read = readActivation(ws);
    if (read.status === "none") return console.log(`no approval on this machine: ${PAUSED_LINE} (activation.mjs approve --print gives the link)`);
    if (read.status === "corrupt") return fail(`the activation state is damaged (${read.error}): nothing of these kinds is supplied until the user approves the current set again on the dashboard; the damaged file is kept`);
    let out = { changed: [], problems: [] };
    try {
      out = ensureMaterialized(ws);
    } catch (e) {
      console.log(`copies not checked: ${e.message}`);
    }
    const groups = Object.entries(read.state.groups);
    console.log(`${groups.length} approved group(s) since ${read.state.baselineAt}; ${pendingGroups(ws).groups.length} waiting for approval`);
    for (const p of out.problems) console.log(`${p.group}: ${p.code}`);
    if (out.changed.length) console.log(`rebuilt copies: ${out.changed.join(", ")}`);
  },

  pending() {
    const p = pendingGroups(ws);
    if (flag("--json")) return console.log(JSON.stringify({ status: p.status, groups: p.groups.map(({ group, kind, state, approved, current, restore }) => ({ group, kind, state, approved, current, restore })), held: p.held }, null, 2));
    if (p.status !== "ok") return console.log(p.status === "none" ? PAUSED_LINE : `the activation state is damaged (${p.error})`);
    for (const g of p.groups) console.log(`${g.state.padEnd(8)} ${g.group}${g.current?.problem ? ` (${g.current.problem})` : ""}`);
    console.log(`${p.groups.length} group(s) waiting for approval${p.groups.length ? ": activation.mjs approve opens the page" : ""}`);
  },

  approve() {
    // Approval is the owner's click in the browser: this command only opens the page.
    const group = positional[0];
    const link = page(group);
    if (flag("--print")) return console.log(link);
    const dodd = path.join(path.dirname(fileURLToPath(import.meta.url)), "dodd.mjs");
    const r = spawnSync(process.execPath, [dodd, "open", "--ws", ws, "--path", link], { stdio: "inherit" });
    process.exitCode = r.status ?? 1;
  },

  "request-restore"() {
    const [group, rev] = positional;
    if (!group || !/^\d+$/.test(rev ?? "")) fail("usage: activation.mjs request-restore <group> <revision>", 2);
    requestRestore(ws, { group, toRevision: Number(rev) });
    console.log(`restore of ${group} to revision ${rev} requested; nothing changes until the user approves it on the dashboard (${page(group)})`);
  },

  "forget-check"() {
    const [group] = positional;
    if (!group?.startsWith("check:")) fail("usage: activation.mjs forget-check check:<PROJECT>/<repo>", 2);
    const { forgot } = forgetCheck(ws, { key: group });
    console.log(forgot ? `${group}: observed command list dropped (an approved revision, if any, is unchanged; a live project is observed again by its next Stop hook)` : `${group}: no observed command list`);
  },

  gc() {
    console.log(`${collectGarbage(ws).removed} object(s) removed`);
  },
};

if (!Object.hasOwn(commands, cmd)) fail("usage: activation.mjs status | pending [--json] | approve [group] [--print] | request-restore <group> <revision> | forget-check <group> | gc   [--ws <folder>]", 2);
try {
  commands[cmd]();
} catch (e) {
  fail(`error: ${e.message}`);
}
