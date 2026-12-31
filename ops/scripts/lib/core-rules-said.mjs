// What an update says on the screen about the workspace's copy of Dodd's rules (migration 0021), and when.
//
// Only what the run record has is said, so nothing is claimed that this run didn't write. upgrade.mjs says it at
// the end, once the update can't go back any more, and update.mjs, which runs it, reads the lines again (rulesSaid)
// for the end of `dodd update` and for the dashboard. migrate.mjs says it itself, unless upgrade.mjs asks it to wait.
import fs from 'node:fs';
import path from 'node:path';
import { CORE_RULES_FILE } from '../../../packages/core-lib/src/core-rules.mjs';
import { execFileSync, spawnSync } from '../../../packages/core-lib/src/child-process.mjs';
import { loadedTwice, planCoreRules } from './core-rules.mjs';
import { isGenerated } from './codex-agents-md.mjs';
import { stateDirOf } from './legacy-names.mjs';
import { readRun } from './migration-runs.mjs';

const MIGRATION = '0021-core-rules-copy';
const LINE = /^Dodd's rules(?:, by hand)?: /;

/**
 * What Git has to be told about the files: null when the workspace is not in Git, or Git ignores them. `own`: those with the
 * owner's own words. What Git ignores of these is private: no command here adds it.
 */
export function gitStep(ws, files, own = []) {
  try {
    const out = execFileSync('git', ['--no-optional-locks', '-C', ws, 'status', '--porcelain', '-z', '--untracked-files=all', '--', ...files],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true, timeout: 10000, env: { ...process.env, LC_ALL: 'C' } });
    const changed = out.split('\0').filter(Boolean); // with -z Git puts no quotes around a path with a space or an é
    const asks = (...args) => spawnSync('git', ['-C', ws, ...args], { stdio: 'ignore', windowsHide: true, timeout: 10000 }).status === 0;
    const unseen = files.filter((f) => asks('check-ignore', '-q', '--', f));
    const hidden = unseen.filter((f) => own.includes(f));
    if (hidden.length) {
      const rest = gitStep(ws, files.filter((f) => !hidden.includes(f)));
      const more = hidden.map((f) => (f === CORE_RULES_FILE ? `Git ignores ${f}, so another computer has no rules until its own update`
        : asks('ls-files', '--error-unmatch', '--', CORE_RULES_FILE) ? `your own file was in Git and is not any more, because Git ignores ${f}: git add -f ${f} keeps it there` : null));
      return [rest, ...more].filter(Boolean).join('; ') || null;
    }
    const ignored = unseen;
    if (ignored.length && changed.length) return `Git ignores ${ignored.join(' and ')}: git add -f ${ignored.join(' ')}, then commit together with CLAUDE.md, or another computer has no rules until its own update`;
    const fresh = files.filter((f) => changed.some((l) => l.startsWith('??') && l.endsWith(f)));
    if (fresh.length) return `git add ${fresh.join(' ')}, then commit${files.includes('CLAUDE.md') && !fresh.includes('CLAUDE.md') ? ' together with CLAUDE.md' : ''}`;
    const names = files.filter((f) => changed.some((l) => l.endsWith(f)));
    return names.length ? `commit ${names.join(' and ')}` : null;
  } catch (e) {
    return /not a git repository/.test(String(e.stderr)) ? null : `if this workspace is in Git, git add ${CORE_RULES_FILE}, then commit`;
  }
}

/** AGENTS.md, which Codex and Antigravity read, is made from the rules: null when the workspace has none of Dodd's. */
function syncStep(ws) {
  try { if (!isGenerated(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'))) return null; } catch (e) { if (e.code === 'ENOENT') return null; }
  return 'if you use Codex, dodd sync codex; if you use Antigravity, dodd sync antigravity';
}

/** What this migration run did to the rules, and what is left to do by hand: at most two lines, none when it did nothing. */
export function rulesWritten(ws, run) {
  if (!run) return [];
  const { record } = readRun(stateDirOf(ws), run);
  const own = record.state === 'applied' ? record.entries.filter((e) => e.migration === MIGRATION) : [];
  const wrote = (file) => own.some((e) => ['create', 'write'].includes(e.op) && (e.via ?? e.path) === file);
  const files = [CORE_RULES_FILE, 'CLAUDE.md'].filter(wrote);
  if (!files.length) return [];
  const beside = own.find((e) => e.op === 'create' && /(?:^|\/)dodd-core\.own(?:-\d+)?\.md$/.test(e.via ?? e.path));
  const moved = beside && (beside.via ?? beside.path);
  const what = [wrote('CLAUDE.md') && `CLAUDE.md was changed${wrote(CORE_RULES_FILE) ? '' : `: it imports ${CORE_RULES_FILE} now`}`, wrote(CORE_RULES_FILE) && `${CORE_RULES_FILE} ${wrote('CLAUDE.md') ? '' : 'was '}written`,
    moved && `your own file of that name is ${moved} now`].filter(Boolean);
  // CLAUDE.md now leads to the copy, so one that was there before has to be in Git, too.
  const kept = !wrote(CORE_RULES_FILE) && fs.existsSync(path.join(ws, CORE_RULES_FILE)) ? [CORE_RULES_FILE] : [];
  const mine = moved ? [moved] : [];
  const steps = [gitStep(ws, [...kept, ...files, ...mine], [...kept, ...mine]), syncStep(ws)].filter(Boolean);
  return [`Dodd's rules: ${what.join(' and ')}.`, ...(steps.length ? [`Dodd's rules, by hand: ${steps.join('; ')}.`] : [])];
}

/** The lines for the end of an update with this migration run (null: none ran). Never fails an update. */
export function rulesNews(ws, core, run) {
  try {
    const { newer, own } = planCoreRules(ws, core);
    const twice = loadedTwice(ws, core);
    return [...rulesWritten(ws, run), ...(own?.includes("can't be read") ? [`Dodd's rules: ${own}, so nothing was changed. The next update tries again.`] : []), ...(twice ? [`Dodd's rules: ${twice}.`] : []), ...(newer ? [`Dodd's rules: ${newer}. Update this Dodd, too; if the file is wrong, dodd doctor says what to do.`] : [])];
  } catch { return []; }
}

/** The same lines, read from what upgrade.mjs printed. */
export const rulesSaid = (output) => String(output).replace(/\r/g, '').split('\n').filter((l) => LINE.test(l));

/** After a way back that left the copy alone: CLAUDE.md imports the core's file again, so Claude Code would load both. */
export function rulesTwice(ws, core) {
  try {
    const { claudeMd, cut } = fs.existsSync(path.join(ws, CORE_RULES_FILE)) ? planCoreRules(ws, core) : {};
    if (!claudeMd || cut) return null; // a file of one line brings no rules
    return `Dodd's rules load twice now: CLAUDE.md imports the ones of Dodd's folder again, and ${CORE_RULES_FILE} was left alone. Move what you wrote in it yourself to CLAUDE.md, then delete it.`;
  } catch { return null; }
}
