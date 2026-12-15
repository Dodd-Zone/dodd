// Fixture for migrations.selftest.mjs (not a real migration): a migration that needs a person when the
// workspace has two candidate folders, and is not needed otherwise. Its apply is never reached.
import fs from 'node:fs';
import path from 'node:path';

export const id = '0903-fixture-manual';
export const title = 'Fixture: pick one of two candidate folders';

const candidates = (ws) => ['fixture-a', 'fixture-b'].filter((d) => fs.existsSync(path.join(ws, 'content', d)));

export function detect(ctx) {
  const found = candidates(ctx.ws);
  if (found.length < 2) return { needed: false };
  return { manual: `two candidate folders (content/${found.join(', content/')}): move one by hand` };
}

export function apply() {
  throw new Error('a manual migration is never applied');
}
