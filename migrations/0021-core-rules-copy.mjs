// The workspace has its own copy of Dodd's rules, .claude/rules/dodd-core.md, so Claude Code loads them without
// asking about files outside the workspace. detect() compares the copy with this core's rules, so this migration
// is needed again after every update that changed them: it is also what keeps the copy up to date. A copy that a
// newer Dodd wrote is left alone.
import fs from 'node:fs';
import path from 'node:path';
import { CORE_RULES_FILE } from '../packages/core-lib/src/core-rules.mjs';
import { planCoreRules } from '../ops/scripts/lib/core-rules.mjs';

export const id = '0021-core-rules-copy';
export const title = "Dodd's rules as a file in the workspace";

export function detect(ctx) {
  const p = planCoreRules(ctx.ws, ctx.core, { home: ctx.home });
  const steps = [
    p.moved && `move your ${CORE_RULES_FILE} to ${p.moved}`,
    p.file && `write ${CORE_RULES_FILE}`,
    p.claudeMd && `import that file in CLAUDE.md in place of the core's`,
  ].filter(Boolean);
  if (!steps.length) return { needed: false, note: p.newer };
  if (p.newer) steps.push(p.newer);
  return {
    needed: true,
    plan: steps.join('; '),
    writes: [
      ...(p.moved ? [{ op: 'write', path: p.moved }] : []),
      ...(p.file ? [{ op: 'write', path: CORE_RULES_FILE }] : []),
      ...(p.claudeMd ? [{ op: 'write', path: 'CLAUDE.md' }] : []),
    ],
  };
}

export function apply(ctx) {
  const p = planCoreRules(ctx.ws, ctx.core, { home: ctx.home });
  const file = path.join(ctx.ws, CORE_RULES_FILE);
  const claudeMd = path.join(ctx.ws, 'CLAUDE.md');
  // The copy first: at no moment are the rules reachable nowhere.
  // The owner's file is copied and then replaced, not moved: a move with a new file in its place can't be taken back twice,
  // as an update does whose way back was stopped, and it is the Dodd from before the update that takes it back.
  if (p.moved) ctx.writeFile(path.join(ctx.ws, p.moved), fs.readFileSync(file), { mode: fs.statSync(file).mode & 0o7777 });
  if (p.file) ctx.writeFile(file, p.file);
  if (p.claudeMd) {
    ctx.backup(claudeMd);
    ctx.writeFile(claudeMd, p.claudeMd);
  }
  return { changed: [p.moved, p.file && CORE_RULES_FILE, p.claudeMd && 'CLAUDE.md'].filter(Boolean) };
}
